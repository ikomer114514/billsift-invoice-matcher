"""BillSift — local-only HTTP interface. Start with python app.py."""
import argparse
import base64
import csv
import hashlib
import io
import json
import re
import secrets
import threading
import webbrowser
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import engine as e

HERE=Path(__file__).resolve().parent
TOKEN=secrets.token_urlsafe(30)
MAX=60*1024*1024

def cells(values):
    for item in values:
        s=str(item)
        yield "'"+s if s.lstrip().startswith(("=","+","-","@")) or s.startswith(("\t","\n","\r")) else s

def as_csv(header,rows):
    buf=io.StringIO(newline="")
    writer=csv.writer(buf)
    writer.writerow(header)
    writer.writerows(cells(row) for row in rows)
    return buf.getvalue().encode("utf-8-sig")

def decode(value):
    return base64.b64decode(value,validate=True)

class Batch:
    def __init__(self,p):
        self.demo=bool(p.get("demo"))
        if self.demo:
            folder=HERE/"samples"
            text=(folder/"statement.csv").read_text("utf-8")
            files=[(f.name,f.read_bytes()) for f in sorted(folder.glob("*.pdf"))]
            self.terms=["Moss Studio","DEMO-7788"]
            self.window=2
        else:
            text=decode(p["csv"]).decode("utf-8-sig")
            files=[(f["name"],decode(f["data"])) for f in p["docs"]]
            self.terms=[x.strip() for x in re.split(r"[\n|]",p["buyer"]) if e.norm(x)]
            self.window=int(p["window"])
        if not 0<=self.window<=31 or len(self.terms)>6 or any(len(t)>100 for t in self.terms):
            raise ValueError("0–31 days · up to 6 keywords, 100 characters each")
        self.rows,self.skipped=e.statement(text,p.get("positive",False),p.get("us",False))
        self.source=text
        self.positive=bool(p.get("positive"))
        self.us=bool(p.get("us"))
        self.docs=[]
        self.data=[]
        self.hashes=set()
        self.duplicates=[]
        self.manual={}
        self.notes={}
        self.add(files)
        if p.get("saved") and not self.demo:
            self.update(p["manual"],p["notes"])

    def snapshot(self):
        def b64(raw):
            return base64.b64encode(raw).decode("ascii")
        return dict(format="BillSift/1",csv=b64(self.source.encode("utf8")),
                    docs=[dict(name=d["name"],data=b64(data)) for d,data in zip(self.docs,self.data)],
                    buyer="\n".join(self.terms),window=self.window,positive=self.positive,us=self.us,
                    manual=self.manual,notes=self.notes,duplicates=self.duplicates)

    def add(self,files):
        if len(self.docs)+len(files)>150 or sum(map(len,self.data))+sum(len(b) for n,b in files)>MAX:
            raise ValueError("每批最多 150 份 PDF，合计 60 MiB / Batch limit: 150 PDFs, 60 MiB")
        pending=[]
        hashes=self.hashes.copy()
        duplicates=[]
        for name,data in files:
            name=re.split(r"[/\\]",name)[-1][:200]
            if not name.lower().endswith(".pdf") or len(data)>12*1024*1024:
                raise ValueError("每份 PDF 限 12 MiB / PDF only, max 12 MiB per file")
            h=hashlib.sha256(data).digest()
            if h in hashes:
                duplicates.append(name)
                continue
            hashes.add(h)
            text=e.extract(data)
            if self.demo and not text:
                text="\n".join(re.findall(r"\(([^()]*)\) Tj",data.decode("ascii")))
            pending.append((e.describe(name,text),data))
        self.hashes=hashes
        self.duplicates.extend(duplicates)
        for doc,data in pending:
            self.docs.append(doc)
            self.data.append(data)
        self.hits=e.candidates(self.rows,self.docs,self.terms,self.window)
        self.update(self.manual,self.notes)

    def update(self,manual,notes):
        for v in manual.values():
            if v not in ("missing","excluded") and not (type(v) is int and 0<=v<len(self.docs)):
                raise ValueError("Invalid document")
        results=e.reconcile(self.rows,self.hits,manual)
        self.results=results
        self.manual=manual
        self.notes={k:str(v)[:300] for k,v in notes.items()}
        self.version=secrets.token_hex(10)

    def view(self):
        docs=[{k:v for k,v in d.items() if k not in ("text","search")} | {"snippet":d["text"][:2200]}
              for d in self.docs]
        return dict(rows=self.results,skipped=self.skipped,docs=docs,duplicates=self.duplicates,
                    manual=self.manual,notes=self.notes,version=self.version,demo=self.demo,
                    terms=self.terms,window=self.window,tool=bool(e.PDF_TOOL))

    def ledger(self,kinds):
        head=["csv_row","id","date","merchant","currency","expense","original_currency","original_amount",
              "status","document_or_suggestion","warnings","buyer_terms_not_found","note"]
        records=[]
        for r in self.results:
            if r["status"] not in kinds: continue
            doc=self.docs[r["doc"]] if r["doc"] is not None else {}
            flags=r["flags"].copy()
            if r["duplicate"] and "dup" not in flags: flags.append("dup")
            records.append([r["line"],r["ref"],r["date"],r["merchant"],r["currency"],r["amount"],
              *(r["fx"] or ["",""]),r["status"],doc.get("name",""),"|".join(flags),
              "|".join(doc.get("missing",[])),self.notes.get(str(r["id"]),"")])
        return as_csv(head,records)

    def package(self,confirmed_only=False):
        out=io.BytesIO()
        used=set()
        with zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED) as z:
            keep=("manual",) if confirmed_only else ("manual","matched")
            z.writestr("ledger.csv",self.ledger(["matched","manual","review","missing","excluded"]))
            if confirmed_only:
                z.writestr("unconfirmed.csv",self.ledger(["matched"]))
            z.writestr("missing.csv",self.ledger(["missing"]))
            z.writestr("review.csv",self.ledger(["review"]))
            for r in self.results:
                if r["status"] not in keep: continue
                safe=re.sub(r"[^\w-]","_",r["brand"])[:45]
                label=f"{r['line']:04d}_{r['date']}_{safe}_{r['currency']}_{r['amount']}.pdf"
                used.add(r["doc"])
                z.writestr("documents/"+label,self.data[r["doc"]])
            unused=[[d["name"],"unused" if d["snippet"] else "unreadable"] for i,d in enumerate(self.view()["docs"]) if i not in used]
            unused.extend([name,"duplicate_bytes"] for name in self.duplicates)
            z.writestr("unused.csv",as_csv(["filename","reason"],unused))
            z.writestr("README.txt",("DEMO ONLY\n" if self.demo else "")+
                f"BillSift | {len(self.rows)} expenses | {self.skipped} rows skipped by sign/zero | +/- {self.window} days\n"
                f"Manual confirmations only: {confirmed_only}. If true, unconfirmed.csv lists automatic matches left out.\n"
                "Matched = automatic suggestion. Manual = user confirmed. Review = unresolved, first candidate listed.\n"
                "Missing = no usable match or marked missing. Excluded = user dismissed. Check all decisions before use.\n"
                "Only matched/manual files included; filename starts with csv_row. Unused lists unassigned files.\n"
                "Flags: vendor/date = weak evidence, dates/totals = ambiguous, buyer = required text not found,\n"
                "receipt/credit = document type, fx = alternate amount, dup = repeated ID, multiple/shared = collision,\n"
                "override = manual pairing outside the automatic rules. No tax or authenticity checks.\n")
        return out.getvalue()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self,data,kind="application/json",status=200):
        if isinstance(data,dict): data=json.dumps(data,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def host_ok(self):
        return self.headers.get("Host")==self.server.address

    def do_GET(self):
        if not self.host_ok(): return self.reply({},status=403)
        if self.path=="/":
            html=(HERE/"index.html").read_text("utf8").replace("__TOKEN__",TOKEN).replace("__PDF__",str(int(bool(e.PDF_TOOL))))
            return self.reply(html.encode(),"text/html; charset=utf-8")
        if self.path in ("/ui.js","/review.js","/style.css"):
            return self.reply((HERE/self.path[1:]).read_bytes(),"text/javascript; charset=utf-8" if self.path.endswith(".js") else "text/css")
        if self.path=="/template.csv":
            return self.reply((HERE/"samples/statement.csv").read_bytes(),"text/csv")
        return self.reply({},status=404)

    def do_POST(self):
        with self.server.batch_lock:
            self.process_request()

    def process_request(self):
        if not self.host_ok() or self.headers.get("X-BillSift")!=TOKEN or self.headers.get("Origin")!="http://"+self.server.address:
            return self.reply({},status=403)
        try:
            size=int(self.headers.get("Content-Length","0"))
            if not 0<size<=86*1024*1024:
                raise ValueError("请求超过限制 / Request too large")
            p=json.loads(self.rfile.read(size))
            b=self.server.batch
            if self.path=="/load":
                b=Batch(p)
                if p.get("saved"):
                    b.duplicates=p.get("duplicates",[])
                self.server.batch=b
            elif b is None or b.version!=p.get("version"):
                return self.reply({"error":"批次已过期，请重新导入 / Batch changed. Please reload."},status=409)
            elif self.path=="/edit":
                b.update(p["manual"],p["notes"])
            elif self.path=="/add":
                if b.demo: raise ValueError("Start a new import first")
                b.add([(f["name"],decode(f["data"])) for f in p["docs"]])
            elif self.path=="/file":
                return self.reply(b.data[int(p["doc"])],"application/pdf")
            elif self.path=="/export":
                return self.reply(b.package(bool(p.get("confirmedOnly"))),"application/zip")
            elif self.path=="/save":
                return self.reply(b.snapshot())
            elif self.path=="/missing":
                return self.reply(b.ledger(["missing","review"]),"text/csv")
            elif self.path=="/reset":
                self.server.batch=None
                return self.reply({})
            else: return self.reply({},status=404)
            self.reply(b.view())
        except UnicodeError:
            self.reply({"error":"请另存为 UTF-8 CSV / Please save as UTF-8 CSV"},status=400)
        except (ValueError,KeyError,IndexError,TypeError,csv.Error) as err:
            self.reply({"error":str(err)[:250]},status=400)
        except (BrokenPipeError,ConnectionResetError):
            pass
        except Exception:
            self.reply({"error":"本地处理失败，请检查文件 / Processing failed. Check the files."},status=500)

def serve(port=0):
    httpd=ThreadingHTTPServer(("127.0.0.1",port),Handler)
    httpd.batch_lock=threading.Lock()
    httpd.address=f"127.0.0.1:{httpd.server_port}"
    httpd.batch=None
    return httpd

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=0)
    parser.add_argument("--no-browser",action="store_true")
    args=parser.parse_args()
    with serve(args.port) as srv:
        url="http://"+srv.address+"/"
        print("BillSift  |  "+url+"  |  Ctrl+C to stop",flush=True)
        if not args.no_browser: threading.Timer(.5,webbrowser.open,args=(url,)).start()
        try: srv.serve_forever()
        except KeyboardInterrupt: pass
