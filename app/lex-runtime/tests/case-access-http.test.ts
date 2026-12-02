import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { UserGroupStore } from "../src/user-groups.js";
import request from "supertest";
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from "vitest";
import {
  createLexHttpApp
} from "../src/http/app.js";
import {
  LexSkillRegistry
} from "../src/registry.js";
import {
  LocalAuthStore
} from "../src/auth/store.js";
import {
  LocalAuthService
} from "../src/auth/service.js";
import {
  AuthSessionManager
} from "../src/auth/session-manager.js";
import {
  LocalCaseFileStore
} from "../src/case-file-store.js";
import {
  LocalCaseAccessService
} from "../src/case-access.js";

const roots: string[] = [];
const DR =
  "dr-02-prawo-cywilne-rodzinne-gospodarcze";

function registry():
  LexSkillRegistry {
  const root =
    fs.mkdtempSync(
      path.join(
        os.tmpdir(),
        "lex-g34cd-http-skills-"
      )
    );
  roots.push(root);
  for (
    const name
    of ["prawo-polskie-v2", DR]
  ) {
    const dir =
      path.join(root, name);
    fs.mkdirSync(
      dir,
      { recursive: true }
    );
    fs.writeFileSync(
      path.join(
        dir,
        "SKILL.md"
      ),
      `---\nname: ${name}\n---\n# test\n`
    );
  }
  fs.writeFileSync(
    path.join(
      root,
      "prawo-polskie-v2",
      "ROUTING-MAP.md"
    ),
    DR + "\n"
  );
  const result =
    new LexSkillRegistry(root);
  result.scan();
  return result;
}

function fixture(existingRoot?: string) {
  const root = existingRoot ?? fs.mkdtempSync(path.join(os.tmpdir(), "lex-g34cd-http-data-"));
  if (!existingRoot) roots.push(root);
  const store =
    new LocalAuthStore({
      rootDir: root
    });
  const auth =
    new LocalAuthService(
      store,
      {
        sessionManager:
          new AuthSessionManager({
            scheduleExpiryTimers:
              false
          }),
        kdf: {
          memoryKiB: 1024,
          iterations: 1,
          parallelism: 1,
          keyLength: 32,
          version: 1
        }
      }
    );
  const files =
    new LocalCaseFileStore({
      rootDir: root
    });
  const cases =
    new LocalCaseAccessService(
      store,
      auth,
      files
    );
  const app =
    createLexHttpApp({
      registry: registry(),
      modelCatalog: {
        list: vi.fn(
          async () => []
        )
      },
      authService: auth,
      caseFileStore: files,
      caseAccessService: cases,
      userGroups: new UserGroupStore(root, (userId) => store.getUserById(userId) !== undefined)
    });
  return {
    app,
    auth,
    store,
    root
  };
}

afterEach(() => {
  while (roots.length) {
    fs.rmSync(
      roots.pop()!,
      {
        recursive: true,
        force: true
      }
    );
  }
});

describe("G34C/G34D HTTP boundary", () => {
  it("lists only authorized cases and denies case writes after grant/revoke policy", async () => {
    const current =
      fixture();

    const bootstrap =
      await request(current.app)
        .post(
          "/api/auth/bootstrap"
        )
        .send({
          loginName: "owner",
          displayName: "Owner",
          password:
            "Owner http bezpieczne haslo 2026"
        })
        .expect(201);

    const ownerToken =
      String(
        bootstrap.body
          .sessionToken
      );

    const createdUser =
      await request(current.app)
        .post(
          "/api/admin/users"
        )
        .set(
          "Authorization",
          `Bearer ${ownerToken}`
        )
        .send({
          loginName: "analyst",
          displayName: "Analyst",
          password:
            "Analyst http bezpieczne haslo 2026"
        })
        .expect(201);

    const targetUserId =
      String(
        createdUser.body
          .user.userId
      );

    const createdCase =
      await request(current.app)
        .post("/api/cases")
        .set(
          "Authorization",
          `Bearer ${ownerToken}`
        )
        .send({
          displayName:
            "Sprawa HTTP"
        })
        .expect(201);

    const caseId =
      String(
        createdCase.body
          .caseId
      );
    expect(
      createdCase.body
    ).toMatchObject({
      role: "OWNER",
      canReidentify: true,
      keyVersion: 1
    });

    await request(current.app)
      .post(
        `/api/cases/${caseId}/access`
      )
      .set(
        "Authorization",
        `Bearer ${ownerToken}`
      )
      .send({
        userId:
          targetUserId,
        role: "ANALYST",
        canReidentify: false
      })
      .expect(201);

    const targetLogin =
      await request(current.app)
        .post("/api/auth/login")
        .send({
          loginName: "analyst",
          password:
            "Analyst http bezpieczne haslo 2026"
        })
        .expect(200);
    const targetToken =
      String(
        targetLogin.body
          .sessionToken
      );

    const overview = (token: string) =>
      request(current.app)
        .post("/api/cases/overview")
        .set("Authorization", `Bearer ${token}`)
        .send({ caseIds: [caseId] })
        .expect(200);
    const ownerOverview = await overview(ownerToken);
    expect(ownerOverview.body.cases[0].team).toEqual({
      owner: "Owner",
      people: [{ name: "Analyst", role: "ANALYST" }],
      sharedCount: 1
    });
    const analystOverview = await overview(targetToken);
    expect(analystOverview.body.cases[0]).not.toHaveProperty("team");

    await request(current.app)
      .post("/api/firm-knowledge")
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(201);
    await request(current.app).get("/api/cases/people-filter").expect(401);

    const peopleFilter = (token: string) =>
      request(current.app)
        .get("/api/cases/people-filter")
        .set("Authorization", `Bearer ${token}`)
        .expect("Cache-Control", "no-store")
        .expect(200);
    const ownerPeople = (await peopleFilter(ownerToken)).body.people;
    expect(ownerPeople).toHaveLength(2);
    expect(ownerPeople).toEqual(expect.arrayContaining([
      { userId: targetUserId, displayName: "Analyst", loginName: "analyst", caseIds: [caseId] },
      expect.objectContaining({ displayName: "Owner", caseIds: [caseId] })
    ]));
    // The analyst owns no cases and has access only to this shared matter.
    expect((await peopleFilter(targetToken)).body.people).toEqual([
      { userId: targetUserId, displayName: "Analyst", loginName: "analyst", caseIds: [caseId] }
    ]);

    const visible =
      await request(current.app)
        .get("/api/cases")
        .set(
          "Authorization",
          `Bearer ${targetToken}`
        )
        .expect(200);

    expect(
      visible.body.cases
    ).toEqual([
      expect.objectContaining({
        caseId,
        role: "ANALYST",
        canReidentify: false
      })
    ]);

    await request(current.app)
      .post(
        `/api/cases/${caseId}/files`
      )
      .set(
        "Authorization",
        `Bearer ${targetToken}`
      )
      .set(
        "Content-Type",
        "application/pdf"
      )
      .set(
        "X-Lex-Filename",
        encodeURIComponent(
          "blocked.pdf"
        )
      )
      .send(
        Buffer.from(
          "%PDF-blocked"
        )
      )
      .expect(403, {
        error:
          "CASE_ACCESS_DENIED"
      });

    const revoke =
      await request(current.app)
        .delete(
          `/api/cases/${caseId}/access/${targetUserId}`
        )
        .set(
          "Authorization",
          `Bearer ${ownerToken}`
        )
        .expect(200);

    expect(
      revoke.body.keyVersion
    ).toBe(2);
    expect((await overview(ownerToken)).body.cases[0].team).toEqual({
      owner: "Owner", people: [], sharedCount: 0
    });
    expect((await overview(targetToken)).body.cases[0]).not.toHaveProperty("team");

    expect((await peopleFilter(ownerToken)).body.people).toEqual([
      expect.objectContaining({ displayName: "Owner", caseIds: [caseId] })
    ]);
    expect((await peopleFilter(targetToken)).body.people).toEqual([]);

    await request(current.app)
      .get(
        `/api/cases/${caseId}`
      )
      .set(
        "Authorization",
        `Bearer ${targetToken}`
      )
      .expect(403, {
        error:
          "CASE_ACCESS_DENIED"
      });

    await request(current.app)
      .post(`/api/cases/${caseId}/access`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ userId: targetUserId, role: "VIEWER", canReidentify: false })
      .expect(201);
    await request(current.app)
      .patch(`/api/admin/users/${targetUserId}/status`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "DISABLED" })
      .expect(200);
    expect((await peopleFilter(ownerToken)).body.people).toEqual([
      expect.objectContaining({ displayName: "Owner", caseIds: [caseId] })
    ]);

    current.auth.close();
  });
});

describe("administrator w sprawie", () => {
  it("admin dopuszczony do sprawy jako przeglądający ma pełne prawa i dostęp do oryginałów", async () => {
    const admin = { loginName: "admin", password: "Admin http bezpieczne haslo 2026" };
    const lawyer = { loginName: "lawyer", password: "Lawyer http bezpieczne haslo 2026" };
    const api = request(fixture().app);
    const bootstrap = await api.post("/api/auth/bootstrap").send({ ...admin, displayName: "Admin" }).expect(201);
    const adminAuth = { Authorization: `Bearer ${bootstrap.body.sessionToken}` };
    const { body: account } = await api.post("/api/admin/users").set(adminAuth).send({ ...lawyer, displayName: "Lawyer" }).expect(201);
    const { body: login } = await api.post("/api/auth/login").send(lawyer).expect(200);
    const lawyerAuth = { Authorization: `Bearer ${login.sessionToken}` };
    const { body: matter } = await api.post("/api/cases").set(lawyerAuth).send({ displayName: "Sprawa prawnika" }).expect(201);
    await api.post(`/api/cases/${matter.caseId}/access`).set(lawyerAuth)
      .send({ userId: bootstrap.body.user.userId, role: "VIEWER", canReidentify: false }).expect(201);
    await api.get("/api/cases").set(adminAuth).expect(200)
      .expect(({ body }) => expect(body.cases).toContainEqual(expect.objectContaining({ caseId: matter.caseId, role: "OWNER", canReidentify: true })));
    // The lawyer keeps what was granted: no admin rights for others.
    await api.get("/api/cases").set(lawyerAuth).expect(200)
      .expect(({ body }) => expect(body.cases).toContainEqual(expect.objectContaining({ caseId: matter.caseId, role: "OWNER" })));
    expect(account.user.appRole ?? "USER").not.toBe("ADMIN");
  });
});

describe("organizacyjne przypisanie zespołu do sprawy", () => {
  it("migrates an existing case, persists assignments, and scopes reads and writes to the owner", async () => {
    const owner = { loginName: "owner", password: "Owner http bezpieczne haslo 2026" };
    const viewer = { loginName: "viewer", password: "Viewer http bezpieczne haslo 2026" };
    const original = fixture();
    const api = request(original.app);
    const bootstrap = await api.post("/api/auth/bootstrap")
      .send({ ...owner, displayName: "Owner" }).expect(201);
    const ownerAuth = { Authorization: `Bearer ${bootstrap.body.sessionToken}` };
    const { body: viewerAccount } = await api.post("/api/admin/users").set(ownerAuth)
      .send({ ...viewer, displayName: "Viewer" }).expect(201);
    const userId = viewerAccount.user.userId;
    const { body: colleague } = await api.post("/api/admin/users").set(ownerAuth)
      .send({ loginName: "colleague", displayName: "Colleague", password: "Colleague http bezpieczne haslo 2026" }).expect(201);
    const { body: matter } = await api.post("/api/cases").set(ownerAuth)
      .send({ displayName: "Sprawa istniejąca" }).expect(201);
    const { caseId } = matter;
    await api.post(`/api/cases/${caseId}/access`).set(ownerAuth)
      .send({ userId, role: "VIEWER", canReidentify: false }).expect(201);
    const { body: first } = await api.post("/api/user-groups").set(ownerAuth)
      .send({ name: "Procesy", memberUserIds: [] }).expect(201);
    const { body: second } = await api.post("/api/user-groups").set(ownerAuth)
      .send({ name: "Opinie", memberUserIds: [userId, colleague.user.userId] }).expect(201);
    original.store.close();

    const legacyDatabase = new DatabaseSync(original.store.dbPath);
    legacyDatabase.exec("DROP TABLE case_team_assignments");
    legacyDatabase.close();

    const migrated = fixture(original.root);
    const upgraded = request(migrated.app);
    const login = async (client: typeof upgraded, account: typeof owner) => {
      const { body } = await client.post("/api/auth/login").send(account).expect(200);
      return { Authorization: `Bearer ${body.sessionToken}` };
    };
    const upgradedOwnerAuth = await login(upgraded, owner);
    const viewerAuth = await login(upgraded, viewer);
    const firstAssignment = `/api/cases/${caseId}/team-assignments/${first.groupId}`;
    const secondAssignment = `/api/cases/${caseId}/team-assignments/${second.groupId}`;
    const { body: before } = await upgraded.get(`/api/cases/${caseId}/access`).set(upgradedOwnerAuth).expect(200);
    expect(before.access).toHaveLength(2);
    const originalGrants = migrated.store.listCaseAccess(caseId);
    await upgraded.get("/api/case-team-assignments").set(upgradedOwnerAuth).expect(200)
      .expect(({ body }) => expect(body.assignments).toEqual([]));
    await upgraded.get("/api/case-team-assignments").expect(401);
    await upgraded.put(firstAssignment).set(viewerAuth).expect(403);
    await upgraded.put(firstAssignment).set(upgradedOwnerAuth).expect(200, { assigned: true });
    await upgraded.put(firstAssignment).set(upgradedOwnerAuth).expect(200, { assigned: true });
    await upgraded.put(secondAssignment).set(upgradedOwnerAuth).expect(200, { assigned: true });
    await upgraded.delete(firstAssignment).set(viewerAuth).expect(403);
    await upgraded.get("/api/case-team-assignments").set(viewerAuth).expect(200)
      .expect(({ body }) => expect(body.assignments).toEqual([]));
    await upgraded.get(`/api/cases/${caseId}/access`).set(upgradedOwnerAuth).expect(200, before);
    await upgraded.get("/api/cases").set(upgradedOwnerAuth).expect(200)
      .expect(({ body }) => expect(body.cases).toContainEqual(expect.objectContaining({ caseId, keyVersion: 1 })));
    migrated.store.close();

    const reopened = fixture(original.root);
    const client = request(reopened.app);
    const currentOwnerAuth = await login(client, owner);
    await client.patch(`/api/user-groups/${first.groupId}`).set(currentOwnerAuth)
      .send({ name: "Postępowania", memberUserIds: [userId] }).expect(200);
    await client.get("/api/case-team-assignments").set(currentOwnerAuth).expect(200)
      .expect(({ body }) => {
        expect(body.teams).toContainEqual({ groupId: first.groupId, name: "Postępowania" });
        expect(body.assignments).toHaveLength(2);
        expect(body.assignments).toEqual(expect.arrayContaining([
          { caseId, groupId: first.groupId }, { caseId, groupId: second.groupId }
        ]));
      });
    await client.delete(`/api/user-groups/${first.groupId}`).set(currentOwnerAuth).expect(200);
    await client.put(firstAssignment).set(currentOwnerAuth).expect(404);
    await client.post("/api/user-groups").set(currentOwnerAuth).send({ name: "Postępowania" }).expect(201);
    await client.get("/api/case-team-assignments").set(currentOwnerAuth).expect(200)
      .expect(({ body }) => expect(body.assignments).toEqual([{ caseId, groupId: second.groupId }]));
    await client.delete(secondAssignment).set(currentOwnerAuth).expect(200, { assigned: false });
    await client.delete(secondAssignment).set(currentOwnerAuth).expect(200, { assigned: false });
    await client.get("/api/case-team-assignments").set(currentOwnerAuth).expect(200)
      .expect(({ body }) => expect(body.assignments).toEqual([]));
    expect(reopened.store.listCaseAccess(caseId)).toEqual(originalGrants);
    await client.put(secondAssignment).set(currentOwnerAuth).expect(200);
    await client.post(`/api/cases/${caseId}/transfer-owner`).set(currentOwnerAuth)
      .send({ userId, password: owner.password }).expect(200);
    const newOwnerAuth = await login(client, viewer);
    await client.get("/api/case-team-assignments").set(currentOwnerAuth).expect(200)
      .expect(({ body }) => expect(body.assignments).toEqual([]));
    await client.get("/api/case-team-assignments").set(newOwnerAuth).expect(200)
      .expect(({ body }) => expect(body.assignments).toEqual([{ caseId, groupId: second.groupId }]));
    // The former owner is the administrator: full rights in every case it is a member of (user 2026-12-02).
    await client.delete(secondAssignment).set(currentOwnerAuth).expect(200, { assigned: false });
    reopened.store.close();
  });
});
