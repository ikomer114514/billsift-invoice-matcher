"""Build synthetic PDFs with selectable text, no third-party packages."""
import csv
from pathlib import Path

ROOT=Path(__file__).resolve().parent/"samples"
def pdf(lines):
    parts=["BT /F1 19 Tf 56 754 Td"]
    for line in lines:
        parts.append(f"({line}) Tj 0 -36 Td /F1 13 Tf")
    data=("\n".join(parts)+" ET\n").encode("ascii")
    objs=[b"<< /Type /Catalog /Pages 2 0 R >>",
       b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
       b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
       b"<< /Length %d >>\nstream\n"%len(data)+data+b"endstream",
       b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    content=b"%PDF-1.4\n"
    offsets=[]
    for i,obj in enumerate(objs,1):
        offsets.append(len(content))
        content+=f"{i} 0 obj\n".encode()+obj+b"\nendobj\n"
    pos=len(content)
    content+=b"xref\n0 6\n0000000000 65535 f \n"
    for offset in offsets:
        content+=b"%010d 00000 n \n"%offset
    return content+b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"%pos

def generate():
    ROOT.mkdir(exist_ok=True)
    with (ROOT/"statement.csv").open("w",encoding="utf-8",newline="") as f:
        w=csv.writer(f)
        w.writerow(["TransferWise ID","Date","Amount","Currency","Merchant","Description","Exchange To","Exchange To Amount"])
        for i,(vendor,num,ccy,kind) in enumerate([
            ("OpenAI", "20.00","USD","missing"),("GitHub", "10.00","USD","buyer"),
            ("Figma", "16.00","USD","ok"),("Anthropic", "18.42","EUR","fx"),
            ("Vercel", "20.00","USD","ok"),("Cloudflare", "25.00","USD","missing"),
            ("Notion", "12.00","USD","double"),("Hetzner", "8.90","EUR","ok"),
            ("Linear", "10.00","USD","ok"),("Cursor", "20.00","USD","ok")]):
            day=28-i*3
            alt=["USD","20.00"] if kind=="fx" else ["",""]
            w.writerow([f"CARD-DEMO-{i+1:02d}",f"{day:02d}-11-2026","-"+num,ccy,vendor.upper(),"Demo subscription",*alt])
            if kind=="missing": continue
            amount=" ".join(alt) if kind=="fx" else ccy+" "+num
            for j in range(2 if kind=="double" else 1):
                no=f"DEMO-{day:02d}{j+1}"
                data=pdf([("Receipt" if kind=="buyer" else "Invoice")+"  #"+no,
                          "Supplier: "+vendor,f"Date: 2026-11-{day:02d}","Bill to: Moss Studio",
                          "Buyer ID: DEMO-7788" if kind!="buyer" else "Individual plan",
                          "Description: Software subscription","Total: "+amount,
                          "SAMPLE ONLY - fictional record - not a proof of payment"])
                (ROOT/f"{vendor}-{no}.pdf").write_bytes(data)
        w.writerow(["DEMO-REFUND","29-11-2026","12.00","USD","Notion","Refund","",""])
if __name__=="__main__":
    generate()
