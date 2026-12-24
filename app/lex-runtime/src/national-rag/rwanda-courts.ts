/**
 * Rwanda's courts by place: annexes I and II to Law n° 30/2018 of 02/06/2018 determining the jurisdiction of courts
 * (Official Gazette special of 02/06/2018), copied from the act's text. Primary Court, district, sectors.
 */
export const RWANDA_COURTS_SOURCE = "https://www.amategeko.gov.rw/view/doc/3999/4177";
const PRIMARY: ReadonlyArray<readonly [court: string, district: string, sectors: string]> = [
  ["Nyarugenge", "Nyarugenge", "Nyamirambo Rwezamenyo Mageragere Kimisagara Nyakabanda Kigali Nyarugenge Kanyinya Muhima Gitega"],
  ["Kicukiro", "Kicukiro", "Kigarama Kicukiro Gikondo Niboye Kagarama Gahanga Gatenga Nyarugunga Kanombe Remera Kimihurura"],
  ["Gasabo", "Gasabo", "Kacyiru Kimironko Gatsata Jabana Kinyinya Gisozi Jali Rusororo Ndera Gikomero Bumbogo Rutunga Masaka Nduba"],
  ["Kirehe", "Kirehe", "Kirehe Kigina Kigarama Gatore Gahara Musaza"],
  ["Nyarubuye", "Kirehe", "Nyarubuye Mushikiri Nasho Mpanga Mahama Nyamugari"],
  ["Kibungo", "Ngoma", "Kibungo Rukira Murama Remera Rurenge Karembo Kazo"],
  ["Sake", "Ngoma", "Sake Zaza Rukumberi Jarama Mutendeli Mugesera Gashanda"],
  ["Kabarondo", "Kayonza", "Kabarondo Ruramira Murama Kabare Rwinkwavu Ndego Nyamirama"],
  ["Kigabiro", "Rwamagana", "Kigabiro Munyaga Musha Munyiginya Gishari Fumbwe Muhazi"],
  ["Nzige", "Rwamagana", "Nzige Nyakariro Karenge Gahengeri Muyumbu Rubona Mwulire"],
  ["Nyamata", "Bugesera", "Nyamata Mwogo Ntarama Juru Gashora Rweru Mayange Rilima Ruhuha Ngeruka Kamabuye Mareba Shyara Nyarugenge Musenyi"],
  ["Kiramuruzi", "Gatsibo", "Kiramuruzi Kabarore Rugarama Rwimbogo Murambi Gasange Kiziguro Muhura Remera Rukara Mwili Gahini Murundi Mukarange"],
  ["Ngarama", "Gatsibo", "Ngarama Kageyo Nyagihanga Gatsibo Gitoki Katabagemu"],
  ["Nyagatare", "Nyagatare", "Nyagatare Karangazi Tabagwe Matimba Musheli Rwempasha Rwimiyaga"],
  ["Gatunda", "Nyagatare", "Gatunda Karama Rukomo Kiyombe Mukama Mimuli"],
  ["Ndora", "Gisagara", "Ndora Gishubi Save Musha Gikonko Mamba Rusatira Kinazi Mugombwa Mukindo Kigembe Nyanza Kansi Tumba Kibirizi Muganza Mukura"],
  ["Kibeho", "Nyaruguru", "Kibeho Mata Ruramba Cyahinda Nyagisozi Ngoma Ngera Rusenge Ruheru Busanze Nyabimata Muganza Kivu Munini"],
  ["Gasaka", "Nyamagabe", "Gasaka Kamegeli Cyanika Tare Kitabi Kibilizi Uwinkingi Buruhukiro"],
  ["Kaduha", "Nyamagabe", "Kaduha Mbazi Kibumbwe Musange Mushubi Mugano Nkomane Gatare Musebeya"],
  ["Ngoma", "Huye", "Ngoma Gishamvu Karama Huye Maraba Mbazi Rwaniro Ruhashya Simbi Kigoma"],
  ["Busasamana", "Nyanza", "Busasamana Rwabicuma Nyagisozi Cyabakamyi Muyira Kibirizi Ntyazo"],
  ["Ruhango", "Ruhango", "Ruhango Ntongwe Kinazi Kigoma Mukingo Busoro Byimana Mbuye Mwendo Kinihira Bweramana Kabagali"],
  ["Gacurabwenge", "Kamonyi", "Gacurabwenge Rugalika Nyamiyaga Mugina Musambira Rukoma Ngamba Karama Runda"],
  ["Nyamabuye", "Muhanga", "Nyamabuye Shyogwe Nyarusange Muhanga Mushishiro Cyeza Nyarubaka"],
  ["Kiyumba", "Muhanga", "Kiyumba Rugendabali Kabacuzi Rongi Nyabinoni Kibangu Kayumbu Kayenzi"],
  ["Kamembe", "Rusizi", "Kamembe Mururu Giheke Gihundwe Nkanka Nkombo Gashonga"],
  ["Nyakabuye", "Rusizi", "Nyakabuye Gitambi Butare Bweyeye Bugarama Nzahaha Rwimbogo Gikundamvura Muganza"],
  ["Kagano", "Nyamasheke", "Shangi Nyabitekeli Bushenge Karengera Ruharambuga Bushekeri Kagano Kanjongo Rangiro Cyato Kirimbi Macuba Karambi"],
  ["Bwishyura", "Karongi", "Bwishyura Gitesi Rubengera Mubuga Twumba Ruganda Gishyita Rwankuba Mahembe Gihombo"],
  ["Gashari", "Karongi", "Gashari Rugabano Murundi Murambi"],
  ["Gihango", "Rutsiro", "Gihango Manihira Murunda Mushubati Mukura Rusebeya Ruhango Boneza Kivumu Nyabirasi Kigeyo Mushonyi Musasa"],
  ["Ngororero", "Ngororero", "Gatumba Muhororo Bwira Sovu Ndaro Nyange Ngororero Kabaya Muhanda Hindiro Kageyo Kavumu Muringa"],
  ["Mukamira", "Nyabihu", "Mukamira Jenda Kabatwa Bigogwe Kintobo Jomba Shyira Rurembo Rugera Rambura Karago"],
  ["Gisenyi", "Rubavu", "Gisenyi Rubavu Rugerero Nyamyumba Mudende Cyanzarwe Kanzenze Bugeshi Busasamana Nyakiliba Kanama Nyundo"],
  ["Gakenke", "Gakenke", "Gakenke Karambo Nemba Mataba Kivuruga Kamubuga Remera Gashaki Rushashi Minazi Gashenyi Muhondo Ruli Coko Muyongwe Muzo Janja Mugunga Rusasa Rutunga Busengo Rwaza Cyabingo"],
  ["Mbogo", "Rulindo", "Shyorongi Ngoma Cyinzuzi Burega Murambi Masoro Ntarabana"],
  ["Byumba", "Gicumbi", "Byumba Nyankenke Shangasha Manyagiro Rukomo Bwisige Bukure Giti Muko Rwamiko Rutare Nyamiyaga Kinihira Base Bushoki Cyungo"],
  ["Kaniga", "Gicumbi", "Kaniga Mukarange Rushaki Cyumba"],
  ["Gahunga", "Burera", "Gahunga Rugarama Cyanika Kagogo Kinyababa"],
  ["Cyeru", "Burera", "Cyeru Butaro Kivuye Rwerere Gitovu Rusarabuye Rugengabali Ruhunde Bungwe Nemba"],
  ["Muhoza", "Musanze", "Muhoza Cyuve Gacaca Kinigi Nyange Musanze Busogo Gataraga Nkotsi Muko Shingiro Kimonyi"],
];
/** Intermediate Courts and their districts (annex II). */
const INTERMEDIATE: Readonly<Record<string, readonly string[]>> = {
  Nyarugenge: ["Nyarugenge", "Kicukiro"], Gasabo: ["Gasabo", "Bugesera"], Nyagatare: ["Nyagatare", "Gatsibo"],
  Ngoma: ["Ngoma", "Kayonza", "Rwamagana", "Kirehe"], Muhanga: ["Muhanga", "Ruhango", "Kamonyi"], Huye: ["Huye", "Gisagara", "Nyanza"],
  Nyamagabe: ["Nyamagabe", "Nyaruguru"], Rusizi: ["Rusizi", "Nyamasheke"], Karongi: ["Karongi", "Rutsiro"],
  Rubavu: ["Rubavu", "Nyabihu", "Ngororero"], Musanze: ["Burera", "Musanze", "Gakenke"], Gicumbi: ["Gicumbi", "Rulindo"]
};

const plain = (value: string): string => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/\b(?:umurenge|sector|secteur|akarere|district|wa|ka|of)\b/gu, " ").replace(/[^a-z]+/gu, " ").trim();

export type RwandaCourt = { primaryCourt: string; seatDistrict: string; sector?: string; intermediateCourt: string | null };

export function intermediateCourt(district: string): string | null {
  const court = Object.entries(INTERMEDIATE).find(([, districts]) => districts.some((item) => plain(item) === plain(district)))?.[0];
  return court ? `Intermediate Court of ${court}` : null;
}

/** The Primary Court of a sector (several districts have a sector of one name) and the Intermediate Court of its district. */
export function rwandaCourts(place: { sector?: string; district?: string }): RwandaCourt[] {
  const sector = plain(place.sector ?? ""), district = plain(place.district ?? "");
  const found: RwandaCourt[] = [];
  for (const [court, seat, sectors] of PRIMARY) {
    const named = sector ? sectors.split(" ").find((item) => plain(item) === sector) : undefined;
    if (sector ? !named : plain(seat) !== district) continue;
    found.push({ primaryCourt: `Primary Court of ${court}`, seatDistrict: seat, ...(named ? { sector: named } : {}), intermediateCourt: intermediateCourt(seat) });
  }
  // A court's area may reach into another district (Remera of Gasabo: Primary Court of Kicukiro): all are given then.
  const inDistrict = found.filter((item) => plain(item.seatDistrict) === district);
  return district && inDistrict.length ? inDistrict : found;
}

/** Districts, sectors and seats of courts: names of places, not of people. */
export function rwandaPlaces(): string[] {
  return ["Kigali", "Rwanda", ...PRIMARY.flatMap(([court, district, sectors]) => [court, district, ...sectors.split(" ")]), ...Object.values(INTERMEDIATE).flat()];
}
