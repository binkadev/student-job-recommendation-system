from pathlib import Path
rows=[
    "Graduation defense fixture - fictional person",
    "Final-year software engineering student.",
    "Built Java Spring Boot REST services with PostgreSQL.",
    "Used Git and Docker to test backend APIs and document business requirements.",
    "Built an inventory application with Spring Boot and implemented SQL tests.",
    "Reviewed code quality, wrote documentation and supported team deployments.",
]
stream="BT /F1 11 Tf 64 750 Td "+" ".join(("0 -20 Td " if i else "")+"("+line+") Tj" for i,line in enumerate(rows))+" ET"
objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
]
pdf="%PDF-1.4\n"
offsets=[]
for i,obj in enumerate(objects,1):
    offsets.append(len(pdf))
    pdf+=f"{i} 0 obj\n{obj}\nendobj\n"
cross=len(pdf)
pdf+="xref\n0 6\n0000000000 65535 f \n"
pdf+="".join(f"{offset:010} 00000 n \n" for offset in offsets)
pdf+=f"trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n{cross}\n%%EOF\n"
Path("synthetic-english-cv.pdf").write_bytes(pdf.encode("ascii"))
