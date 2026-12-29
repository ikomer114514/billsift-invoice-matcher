"""Optional CLI. No web server or browser required."""
import argparse
import base64
from collections import Counter
from pathlib import Path
from app import Batch
from engine import PDF_TOOL

def main():
    p=argparse.ArgumentParser(description="Check trusted PDF invoices locally. Output must be a new ZIP path.")
    p.add_argument("statement",type=Path)
    p.add_argument("folder",type=Path)
    p.add_argument("output",type=Path)
    p.add_argument("--buyer",action="append",default=[])
    p.add_argument("--window",default=2,type=int)
    p.add_argument("--positive",action="store_true")
    p.add_argument("--us",action="store_true",help="MM/DD/YYYY bank dates")
    args=p.parse_args()
    if not PDF_TOOL:
        p.error("pdftotext required for CLI. Use the portable HTML or install pdftotext.")
    if not args.folder.is_dir() or args.output.suffix.lower()!=".zip":
        p.error("Choose a PDF directory and a new .zip file.")
    files=sorted(f for f in args.folder.iterdir() if f.is_file() and f.suffix.lower()==".pdf")
    if sum(f.stat().st_size for f in files)>60*1024*1024 or args.statement.stat().st_size>2*1024*1024:
        p.error("CSV: 2 MiB. PDFs: 60 MiB total.")
    try:
        batch=Batch(dict(csv=base64.b64encode(args.statement.read_bytes()),
            docs=[dict(name=f.name,data=base64.b64encode(f.read_bytes())) for f in files],
            window=args.window,us=args.us,positive=args.positive,buyer="\n".join(args.buyer)))
        archive=batch.package()
        with args.output.open("xb") as output:output.write(archive)
    except (OSError,ValueError) as err:
        p.error(str(err))
    print("BillSift",dict(Counter(r["status"] for r in batch.results)))
    print("Skipped by sign:",batch.skipped,"| Byte duplicates:",len(batch.duplicates),
          "| Unrecognized total:",sum(not d["amounts"] for d in batch.docs))
    print("Review before sharing:",args.output)

if __name__=="__main__": main()
