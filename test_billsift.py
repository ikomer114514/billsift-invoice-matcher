import base64
import csv
import io
import json
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
import threading
import unittest
from unittest.mock import patch
import zipfile
import app
import engine as e
from make_samples import pdf

HEADER="Date,Merchant,Amount,Currency\n"
LINE="2026-12-10,GitHub,-10.00,USD\n"
TEXT="Invoice\nGitHub Inc.\nDecember 9, 2026\nTotal $10.00 USD\nMoss Ltd\n"

def run_cases(lines=LINE,documents=(TEXT,),terms=(),window=2):
    rows,_=e.statement(HEADER+lines)
    docs=[e.describe(str(i)+".pdf",txt) for i,txt in enumerate(documents)]
    return e.reconcile(rows,e.candidates(rows,docs,terms,window),{})

class Engine(unittest.TestCase):
    def test_wise(self):
        rows,skipped=e.statement("\ufeffDate;Merchant;Amount;Currency;Exchange To;Exchange To Amount\n03-07-2026;OPENAI;-18,45;EUR;USD;20.00\n04-07-2026;A;2;EUR;;")
        self.assertEqual((rows[0]["date"],skipped,rows[0]["fx"]),("2026-07-03",1,["USD","20.00"]))
    def test_localization(self):
        rows,_=e.statement('日期,商户,金额,币种\n12/15/2026,"Smith, Co","1,100.80",cad',True,True)
        self.assertEqual((rows[0]["date"],rows[0]["amount"]),("2026-12-15","1100.80"))
    def test_reject_invalid(self):
        for x in ["",HEADER+"2026-02-29,x,-1,GBP",HEADER+"2026-02-28,x,-1.999,GBP",HEADER+LINE.replace("-","-",1).replace("-10.00","10.00"),HEADER+LINE.strip()+",extra",HEADER+LINE.replace("USD","?")]:
            with self.assertRaises(ValueError):e.statement(x)
    def test_exact_and_buyer(self):
        self.assertEqual(run_cases(terms=["MOSS-Ltd"])[0]["status"],"matched")
        self.assertIn("buyer",run_cases(terms=["DE1234"])[0]["flags"])
    def test_weak_vendor(self):
        self.assertIn("vendor",run_cases(LINE.replace("GitHub","Adobe"))[0]["flags"])
    def test_wrong_amount_currency_or_late(self):
        for line in [LINE.replace("10.00","10.01"),LINE.replace("USD","CAD"),LINE.replace("12-10","12-14")]:
            self.assertEqual(run_cases(line)[0]["status"],"missing")
    def test_collision(self):
        self.assertEqual([x["flags"] for x in run_cases(LINE*2)],[["shared"],["shared"]])
        self.assertIn("multiple",run_cases(documents=[TEXT,TEXT])[0]["flags"])
    def test_totals(self):
        self.assertEqual(run_cases(documents=[TEXT.replace("Total","Subtotal")])[0]["status"],"missing")
        self.assertIn("totals",run_cases(documents=[TEXT+"Total: USD 22.15"])[0]["flags"])
    def test_receipt(self):
        self.assertIn("receipt",run_cases(documents=[TEXT.replace("Invoice","Receipt")])[0]["flags"])
    def test_unreadable(self):
        self.assertEqual(run_cases(documents=[""])[0]["status"],"missing")
    def test_sign_and_formula(self):
        self.assertEqual(list(csv.reader(io.StringIO(app.as_csv(["a"],[["=CMD"]]).decode("utf-8-sig"))))[1],["'=CMD"])
    def test_duplicate_id(self):
        rows,_=e.statement("ID,Date,Merchant,Amount,Currency\n"+("abc,"+LINE)*2)
        self.assertTrue(all(r["duplicate"] for r in rows))
    @unittest.skipUnless(e.PDF_TOOL,"pdftotext not installed")
    def test_real_pdf(self):
        self.assertIn("GitHub",e.extract(pdf(TEXT.splitlines())))

class BatchTests(unittest.TestCase):
    def setUp(self):
        with patch.object(e,"PDF_TOOL",None):
            self.b=app.Batch({"demo":True})
    def test_export(self):
        b=self.b
        self.assertEqual(Counter(r["status"] for r in b.results),dict(matched=5,review=3,missing=2))
        self.assertEqual(b.results[3]["flags"],["fx"])
        with zipfile.ZipFile(io.BytesIO(b.package())) as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(len([n for n in z.namelist() if n.endswith(".pdf")]),5)
            self.assertEqual(len(z.read("missing.csv").splitlines()),3)
            self.assertEqual(len(z.read("review.csv").splitlines()),4)
            self.assertFalse(any("GitHub" in n for n in z.namelist()))
    def test_edits(self):
        b=self.b
        idx=b.results[1]["doc"]
        b.update({"1":idx,"0":"excluded"},{"1":"approved"})
        self.assertEqual(b.results[1]["status"],"manual")
        with self.assertRaises(ValueError):b.update({"1":idx,"2":idx},{})
        self.assertEqual(b.notes["1"],"approved")
        b.update({},{})
        self.assertEqual(b.results[1]["status"],"review")
    def test_strict_export(self):
        b=self.b
        b.update({"1":b.results[1]["doc"]},{"1":"verified"})
        with zipfile.ZipFile(io.BytesIO(b.package(True))) as z:
            self.assertEqual(len([x for x in z.namelist() if x.endswith(".pdf")]),1)
            self.assertEqual(len(z.read("unconfirmed.csv").splitlines()),6)
            self.assertIn("GitHub",next(x for x in z.namelist() if x.endswith(".pdf")))
            self.assertIsNone(z.testzip())
    def test_restore(self):
        b=self.b
        b.update({"1":b.results[1]["doc"],"2":"excluded"},{"1":"verified"})
        p=json.loads(json.dumps(b.snapshot()))
        p["saved"]=True
        restored=app.Batch(p)
        self.assertEqual(restored.data,b.data)
        self.assertEqual(restored.notes,b.notes)
        self.assertEqual(restored.manual,b.manual)
        self.assertEqual(restored.terms,b.terms)
        self.assertEqual(restored.results[1]["status"],"manual")
    def test_add_duplicate(self):
        b=self.b
        b.add([("copy.pdf",b.data[0])])
        self.assertEqual(len(b.docs),9)
        self.assertEqual(b.duplicates,["copy.pdf"])
        with self.assertRaises(ValueError):b.add([("bad.pdf",b"wrong")])
        self.assertEqual(len(b.docs),9)
    @unittest.skipUnless(e.PDF_TOOL,"pdftotext not installed")
    def test_non_demo_import(self):
        b=app.Batch(dict(csv=base64.b64encode((HEADER+LINE).encode()),docs=[],window=2,buyer="Moss Ltd"))
        b.add([("actual.pdf",pdf(TEXT.splitlines()))])
        self.assertEqual(b.results[0]["status"],"matched")
    def test_http_routes_without_sockets(self):
        server=SimpleNamespace(batch=self.b,batch_lock=threading.Lock(),address="127.0.0.1:8321")
        def request(path,data,token=app.TOKEN):
            raw=json.dumps(data).encode()
            h=object.__new__(app.Handler)
            h.server=server
            h.path=path
            h.headers={"Host":server.address,"Origin":"http://"+server.address,"X-BillSift":token,"Content-Length":str(len(raw))}
            h.rfile=io.BytesIO(raw)
            result=[]
            h.reply=lambda obj,kind="",status=200:result.append((status,obj))
            h.do_POST()
            return result[0]
        old={"version":self.b.version}
        self.assertEqual(request("/export",old,"wrong")[0],403)
        self.assertEqual(request("/edit",dict(**old,manual={"0":"excluded"},notes={}))[0],200)
        self.assertEqual(request("/export",old)[0],409)
        self.assertTrue(request("/export",{"version":self.b.version})[1].startswith(b"PK"))
        self.assertEqual(request("/reset",{"version":self.b.version})[0],200)
        self.assertIsNone(server.batch)
if __name__=="__main__":unittest.main()
