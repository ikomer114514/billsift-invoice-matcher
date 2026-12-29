"""Build the portable HTML from local sources and synthetic examples."""
import base64
import json
from pathlib import Path
from engine import BRANDS

ROOT=Path(__file__).resolve().parent
def encoded(p):
    return base64.b64encode(p.read_bytes()).decode()

def build():
    s=ROOT/"samples"
    sample=dict(csv=encoded(s/"statement.csv"),buyer="Moss Studio\nDEMO-7788",window=2,
                docs=[dict(name=f.name,data=encoded(f)) for f in sorted(s.glob("*.pdf"))])
    def read(name):
        return (ROOT/name).read_text("utf8")
    ui=read("ui.js")
    a=ui.index("async function api(")
    b=ui.index("async function download(")
    ui=ui[:a]+read("portable.js")+"\nconst api=portable("+json.dumps(sample)+","+json.dumps(BRANDS)+");\n"+ui[b:]
    ui=ui.replace('href="/template.csv"','href="data:text/csv;base64,'+sample['csv']+'"')
    ui=ui.replace("只读取每份 PDF 的前 5 页","单文件版只读简单字体的部分 PDF 文本流，复杂排版请用完整版")
    ui=ui.replace("First five pages only.","Simple PDF streams only. Use the Python edition for complex files.")
    ui=ui.replace("清空批次或停止服务可释放本地会话","关闭页面后不保存批次").replace("Clear the batch or stop the server to release the session.","Closing the page clears the batch.")
    ui=ui.replace("仅本机处理","本机处理 · 单文件版").replace("Local only","Local · Portable")
    ui=ui.replace('支持拖入对应框。','本版仅支持简单文本 PDF，未识别时请用完整版。').replace('Drop trusted files into their fields.','Simple text PDFs only. For complex PDFs use the full edition.')
    doc=read("index.html").replace("__TOKEN__","offline").replace("__PDF__","1")
    doc=doc.replace('<link rel="stylesheet" href="style.css"><script src="ui.js" defer></script>',"<style>"+read("style.css")+"</style>")
    doc=doc.replace('<script src="review.js" defer></script>',"")
    doc=doc.replace("</body>","<script>"+read("review.js")+"\n"+ui+"</script></body>")
    doc=doc.replace("<title>", """<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>""")
    (ROOT/"BillSift.html").write_text(doc,"utf8")

if __name__=="__main__":
    build()
