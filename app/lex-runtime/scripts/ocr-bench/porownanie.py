"""Czas i dokładność skanera na stronach z strony_akt.py: python porownanie.py <nazwa> '<json opcji PaddleOCR>' [ovf32|ort]
Pierwszy przebieg ma nazwę „baza” (dzisiejszy silnik). Zmienne: LEX_PADDLE_MODEL_DIR, LEX_OCR_ONNX_DIR (modele .onnx)."""
import sys,time,json,os,difflib,re
try: import resource
except ImportError: resource=None
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),"../../../ocr")); os.environ["LEX_OCR_ACCEL"]="off"
import paddle_worker as w, pymupdf, numpy as np
name=sys.argv[1]; kw=json.loads(sys.argv[2]); ov=sys.argv[3] if len(sys.argv)>3 else ""
P=w.PaddleOCR; w.PaddleOCR=lambda **k: P(**{**k,**kw})
e=w.load_engine("pl",False,None); o=e["ocr"]
if ov:
    from onnx_accel import predictors
    root=os.environ["LEX_OCR_ONNX_DIR"]+"/"
    if ov.startswith("ov"):
        import openvino as O; core=O.Core()
        class R:
            def __init__(s,p):
                s.m=core.compile_model(p,"CPU",{"INFERENCE_NUM_THREADS":int(os.environ.get("LEX_OCR_THREADS","4")),"PERFORMANCE_HINT":"LATENCY",**({"INFERENCE_PRECISION_HINT":"f32"} if ov=="ovf32" else {})}); s.r=s.m.create_infer_request()
            def __call__(s,x): 
                s.r.infer({i:v for i,v in enumerate(x)}); return [np.array(s.r.get_output_tensor(i).data) for i in range(len(s.m.outputs))]
    else:
        import onnxruntime as ort
        class R:
            def __init__(s,p): s.m=ort.InferenceSession(p,providers=["CPUExecutionProvider"]); s.n=[i.name for i in s.m.get_inputs()]
            def __call__(s,x): return s.m.run(None,dict(zip(s.n,x)))
    only=os.environ.get("ONLY","")
    for n,p in predictors(o.ocr):
        f=root+n+".onnx"
        if os.path.exists(f) and (not only or only in n): p.runner=R(f)
T=json.load(open("wzor.json")); d=pymupdf.open("akta.pdf"); ts=[];errs=[];tot=0;out=[]
def words(t): return re.sub(r"[„”\"–—]","",t).split()
for i,(n,t) in enumerate(T):
    px=d[i].get_pixmap(dpi=220,alpha=False); im=np.frombuffer(px.samples,np.uint8).reshape(px.height,px.width,px.n)[:,:,:3]
    s=time.perf_counter(); r=w.predict_page(o,im,1,None,False,stamps=True,fold=e["fold"]); ts.append(time.perf_counter()-s); out.append(r["text"])
    a,b=words(t),words(r["text"]); tot+=len(a); errs.append(sum(max(i2-i1,j2-j1) for t_,i1,i2,j1,j2 in difflib.SequenceMatcher(None,a,b,False).get_opcodes() if t_!="equal"))
json.dump(out,open("out-"+name+".json","w"),ensure_ascii=False)
b=json.load(open("out-baza.json")); print(name,"s/str",round(sum(ts)/len(ts),1),[round(x) for x in ts],"slowa",round(100-100*sum(errs)/tot,1),"%",errs,"inne niz dzis",sum(x!=y for x,y in zip(b,out)),"oneDNN",o.mkldnn,o.mkldnn_error,"RSS",resource and resource.getrusage(resource.RUSAGE_SELF).ru_maxrss//1024,flush=True)
