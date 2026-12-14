import { Response } from "express";
import PDFDocument from "pdfkit";

import { IStaffPayslip } from "../../models/Staff";

const inr = (n: number) => `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function streamPayslipPdf(res: Response, slip: IStaffPayslip, restaurantName: string) {
  const doc = new PDFDocument({ size: "A5", margin: 36 });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="payslip-${slip.month}.pdf"`);
  doc.pipe(res);

  doc.fontSize(15).font("Helvetica-Bold").text(restaurantName, { align: "center" });
  doc.fontSize(11).font("Helvetica").text(`Payslip for ${monthLabel(slip.month)}`, { align: "center" });
  doc.moveDown(0.8);
  doc.fontSize(10).font("Helvetica-Bold").text(slip.staffName);
  doc.font("Helvetica").fillColor("#475569");
  if (slip.designation) doc.text(slip.designation);
  if (slip.mobile) doc.text(`Mobile: ${slip.mobile}`);
  doc.fillColor("#000").moveDown(0.6);

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const row = (label: string, value: string, bold = false) => {
    const y = doc.y;
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).text(label, left, y, { width: right - left - 110 });
    doc.text(value, right - 110, y, { width: 110, align: "right" });
  };
  const rule = () => {
    doc.moveDown(0.3).moveTo(left, doc.y).lineTo(right, doc.y).strokeColor("#cbd5e1").stroke().moveDown(0.3);
  };

  doc.font("Helvetica-Bold").fontSize(9).fillColor("#64748b").text("ATTENDANCE").fillColor("#000").moveDown(0.2);
  row("Full days", String(slip.fullDays));
  row("Half days", String(slip.halfDays));
  row("Paid leave", String(slip.leaveDays));
  row("Absent", String(slip.absentDays));
  row("Payable days", String(slip.payableDays), true);
  row("Overtime hours", String(slip.overtimeHours));
  rule();

  doc.font("Helvetica-Bold").fontSize(9).fillColor("#64748b").text("EARNINGS", left).fillColor("#000").moveDown(0.2);
  const base = slip.salaryType === "daily" ? `Wages (${inr(slip.dayRate)} a day)` : `Salary (${inr(slip.baseSalary)} a month)`;
  row(base, inr(slip.earnedSalary));
  row(
    `Overtime (${slip.overtimeHours} h at ${inr(slip.overtimeRate)}, ${slip.overtimePercent ?? 100}%)`,
    inr(slip.overtimePay),
  );
  if (slip.allowance) row("Allowance", inr(slip.allowance));
  if (slip.bonus) row("Bonus", inr(slip.bonus));
  row("Gross pay", inr(slip.grossPay), true);
  rule();

  doc.font("Helvetica-Bold").fontSize(9).fillColor("#64748b").text("DEDUCTIONS", left).fillColor("#000").moveDown(0.2);
  row("Advance taken", inr(slip.advance));
  row("Other deductions", inr(slip.deduction));
  row("Total deductions", inr(slip.totalDeductions), true);
  rule();

  doc.fontSize(12);
  row("Net pay", inr(slip.netPay), true);
  doc.moveDown(0.8).font("Helvetica").fontSize(9).fillColor("#475569");
  doc.text(slip.status === "paid" ? `Paid on ${slip.paidOn ?? ""}${slip.paidMethod ? ` by ${slip.paidMethod}` : ""}` : "Not paid yet", left);
  doc.end();
}
