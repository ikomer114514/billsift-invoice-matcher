"""Statement and document parsing. All money comparisons use Decimal."""
import csv
import io
import os
import re
import shutil
import subprocess
import tempfile
import unicodedata
from collections import Counter
from datetime import datetime
from decimal import Decimal
from pathlib import Path

PDF_TOOL = shutil.which("pdftotext")
if not PDF_TOOL and os.name == "nt":
    tool = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Git/mingw64/bin/pdftotext.exe"
    if tool.exists():
        PDF_TOOL = str(tool)

# Aliases map the description on a card to the name on an invoice.
BRANDS = {
    "OpenAI": ("openai", "chatgpt"),
    "Anthropic": ("anthropic", "claudeai", "claude"),
    "GitHub": ("github",), "Figma": ("figma",), "Vercel": ("vercel",),
    "Notion": ("notionlabs", "notion"), "Linear": ("linearorbit", "linearapp", "linear"),
    "Cloudflare": ("cloudflare",), "Hetzner": ("hetzner",),
    "Cursor": ("cursor", "anysphere"), "Dropbox": ("dropbox",),
    "DigitalOcean": ("digitalocean",), "Slack": ("slack",),
    "JetBrains": ("jetbrains",), "Canva": ("canva",), "Adobe": ("adobe",),
    "AWS": ("amazonwebservices", "aws"), "Zoom": ("zoomus", "zoomvideo"),
}

def norm(s):
    return "".join(x for x in unicodedata.normalize("NFKC", s).casefold() if x.isalnum())

def brand(name):
    v = norm(name)
    return next((b for b, synonyms in BRANDS.items() if any(s in v for s in synonyms)), name.strip())

def money(s):
    v = s.strip().replace("\u2212","-").replace("\xa0","").replace(" ","")
    if v.startswith("(") and v.endswith(")"):
        v = "-" + v[1:-1]
    if re.fullmatch(r"[+-]?\d{1,3}(,\d{3})+\.\d{1,2}", v):
        v = v.replace(",", "")
    elif re.fullmatch(r"[+-]?\d{1,3}(\.\d{3})+,\d{1,2}", v):
        v = v.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"[+-]?\d+,\d{1,2}", v):
        v = v.replace(",", ".")
    if not re.fullmatch(r"[+-]?\d{1,14}(?:\.\d{1,2})?",v):
        raise ValueError("金额格式不明 / Ambiguous amount")
    return Decimal(v)

def day(s, us=False):
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%m/%d/%Y" if us else "%d/%m/%Y",
                "%m-%d-%Y" if us else "%d-%m-%Y", "%d.%m.%Y",
                "%B %d, %Y","%b %d, %Y","%d %B %Y","%d %b %Y"):
        try:
            return datetime.strptime(s.strip(),fmt).date()
        except ValueError:
            pass
    raise ValueError("日期格式不明 / Invalid date")

def currency(s):
    if not re.fullmatch(r"[A-Za-z]{3}", s):
        raise ValueError("需要三位币种代码 / Expected currency code")
    return s.upper()

def statement(text, positive=False, us=False):
    text = text.lstrip("\ufeff").strip()
    if not text or "\ufffd" in text:
        raise ValueError("请用 UTF-8 编码的 CSV / Use a UTF-8 CSV")
    sep = max(",;\t",key=text.splitlines()[0].count)
    reader = csv.reader(io.StringIO(text),delimiter=sep, strict=True)
    keys = list(map(norm,next(reader)))
    if any(n and keys.count(n)>1 for n in keys):
        raise ValueError("表头重复 / Duplicate headers")
    groups = [("date","日期","交易日期","posteddate"),("amount","金额","交易金额"),
              ("currency","币种","货币"),("merchant","商户","商家","vendor","payee","payeename","description","描述")]
    if any(not set(keys).intersection(g) for g in groups):
        raise ValueError("缺少必要列 / Expected Date, Amount, Currency, Merchant or Description")
    rows, skipped = [], 0
    for i, values in enumerate(reader,2):
        if not any(x.strip() for x in values):
            continue
        if len(values)!=len(keys):
            raise ValueError(f"第 {i} 行列数错误 / Column count at row {i}")
        fields = dict(zip(keys,map(str.strip,values)))
        def get(names):
            return next((fields[n] for n in names if fields.get(n)), "")
        try:
            dt, val, ccy, name = map(get,groups)
            val = money(val)
            if (val<=0 if positive else val>=0):
                skipped+=1
                continue
            if not name:
                raise ValueError("缺少商户 / Missing merchant")
            row = dict(id=len(rows),line=i,date=day(dt,us).isoformat(),merchant=name,
                       brand=brand(name),amount=f"{abs(val):.2f}",currency=currency(ccy),
                       ref=get(("transferwiseid","transactionid","id","交易号")),fx=None)
            alt = get(("originalamount","原币金额","exchangetoamount"))
            code = get(("originalcurrency","原币币种","exchangeto"))
            if alt and code and code.upper()!=row["currency"] and money(alt):
                row["fx"]=[currency(code),f"{abs(money(alt)):.2f}"]
            rows.append(row)
        except ValueError as e:
            raise ValueError(f"CSV #{i} · {e}") from e
    if not rows:
        raise ValueError("未找到支出，请检查正负号 / No expenses. Check the sign setting")
    if len(rows)>2000:
        raise ValueError("最多 2000 笔支出 / 2,000 expenses max")
    counts = Counter(r["ref"] for r in rows if r["ref"])
    for r in rows:
        r["duplicate"]=counts[r["ref"]]>1
    return rows, skipped

def extract(data):
    if not data.startswith(b"%PDF-"):
        raise ValueError("不是有效 PDF / Invalid PDF")
    if not PDF_TOOL:
        return ""
    with tempfile.TemporaryDirectory() as folder:
        f = Path(folder)/"input.pdf"
        f.write_bytes(data)
        try:
            result = subprocess.run([PDF_TOOL,"-f","1","-l","5","-layout","-enc","UTF-8",str(f),"-"],
                cwd=folder,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                timeout=10,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            if result.returncode==0:
                return result.stdout[:350000].decode("utf-8","replace").strip()
        except (OSError,subprocess.TimeoutExpired):
            pass
        return ""

MONTH = r"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*"
DATE = re.compile(rf"\b(?:\d{{4}}[-/]\d{{1,2}}[-/]\d{{1,2}}|\d{{1,2}}[./-]\d{{1,2}}[./-]\d{{4}}|{MONTH} \d{{1,2}}, \d{{4}}|\d{{1,2}} {MONTH} \d{{4}})\b",re.I)
CCY = r"(?:USD|EUR|GBP|AUD|CAD|NZD|HKD|SGD|CNY|JPY|CHF|INR|PLN|SEK|DKK|NOK|BRL|TWD|KRW|MXN|AED|ZAR|ILS|THB|CZK|€|£)"
NUM = r"\d(?:[\d.,]*\d)?"
PAIR = re.compile(rf"(?<![A-Za-z])({CCY})\s*[$¥]?\s*({NUM})(?![\d.,])|(?<![\d.,])({NUM})\s*({CCY})(?![A-Za-z])",re.I)
LABEL = re.compile(r"\b(?:amount paid|total paid|grand total|invoice total|total due|amount due|total|paid on)\b|价税合计|实付",re.I)

def describe(name,text):
    dates, amounts = set(),set()
    for ln in text.splitlines():
        line=" ".join(ln.split())
        for found in DATE.findall(line):
            try:
                dates.add(day(found).isoformat())
            except ValueError:
                pass
        if LABEL.search(line) and not re.search(r"\b(?:sub\s*total|total tax|total before|total excluding)\b",line,re.I):
            for left,a,b,right in PAIR.findall(line):
                try:
                    code=(left or right).upper()
                    num=money(a or b)
                    if num>0:
                        amounts.add(({"€":"EUR","£":"GBP"}.get(code,code),f"{num:.2f}"))
                except ValueError:
                    pass
    return dict(name=name,text=text,search=norm(text),dates=sorted(dates),
                amounts=sorted(amounts),receipt=bool(re.search(r"(?im)^\s*(receipt\b|收据)",text))
                and not re.search(r"(?im)^\s*(?:tax\s+)?invoice\b",text),
                credit=bool(re.search(r"(?im)^\s*(credit note|refund\b|credit memo)",text)))

def candidates(rows,docs,terms,window):
    # Build an index first. A shared or ambiguous candidate never auto-clears.
    index={}
    for i,d in enumerate(docs):
        for pair in d["amounts"]:
            index.setdefault(tuple(pair),[]).append(i)
        d["missing"]=[t for t in terms if norm(t) not in d["search"]]
    hits=[]
    for r in rows:
        pairs=[(r["currency"],r["amount"])]
        if r["fx"]:
            pairs.append(tuple(r["fx"]))
        choices=[]
        for i in sorted({i for p in pairs for i in index.get(p,[])}):
            d=docs[i]
            aliases=BRANDS.get(r["brand"],(norm(r["brand"]),))
            vendor=any(len(a)>=3 and a in d["search"] for a in aliases)
            gap=min((abs((datetime.fromisoformat(dt)-datetime.fromisoformat(r["date"])).days)
                     for dt in d["dates"]),default=None)
            if gap is not None and gap>window:
                continue
            if not vendor and gap is None:
                continue
            flags=[]
            if not vendor: flags.append("vendor")
            if gap is None: flags.append("date")
            if len(d["amounts"])>1: flags.append("totals")
            if len(d["dates"])>1: flags.append("dates")
            if d["missing"]: flags.append("buyer")
            if d["receipt"]: flags.append("receipt")
            if d["credit"]: flags.append("credit")
            if r["duplicate"]: flags.append("dup")
            if pairs[0] not in d["amounts"]: flags.append("fx")
            choices.append(dict(doc=i,gap=gap,flags=flags,vendor=vendor))
        choices.sort(key=lambda e:(not e["vendor"], e["gap"] is None, e["gap"] or 0))
        hits.append(choices)
    return hits

def reconcile(rows,hits,decisions):
    used=set()
    valid={str(r["id"]) for r in rows}
    for key,v in decisions.items():
        if key not in valid:
            raise ValueError("Invalid row")
        if isinstance(v,int):
            if v in used:
                raise ValueError("同一张票只能确认一次 / Document already assigned")
            used.add(v)
    free=[[h for h in choices if h["doc"] not in used] if str(i) not in decisions else []
          for i,choices in enumerate(hits)]
    freq=Counter(h["doc"] for choices in free for h in choices)
    out=[]
    for r,choices in zip(rows,free):
        manual=decisions.get(str(r["id"]))
        doc=None
        flags=[]
        if isinstance(manual,int):
            status,doc="manual",manual
            flags=next((e["flags"] for e in hits[r["id"]] if e["doc"]==doc),["override"])
        elif manual in ("excluded","missing"):
            status=manual
        elif not choices:
            status="missing"
        else:
            best=choices[0]
            flags=best["flags"].copy()
            if len(choices)>1: flags.append("multiple")
            if freq[best["doc"]]>1: flags.append("shared")
            status="review" if flags else "matched"
            doc=best["doc"]
        out.append(dict(**r,status=status,doc=doc,flags=flags,choices=choices))
    return out
