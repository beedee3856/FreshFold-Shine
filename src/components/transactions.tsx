"use client";
import { useState } from "react";
import { api, Badge, Form, Modal, Msg, Table, useAction } from "./client";
import { useMe } from "./manage";
import { dateTime, money } from "@/lib/format";
import { PAYMENT_METHODS } from "@/lib/constants";

export function Transactions({ rows, reload }: { rows: any[]; reload: () => void }) {
  const me = useMe();
  const a = useAction(reload);
  const [refund, setRefund] = useState<any>(null);
  return (
    <>
      <Msg a={a} />
      <Table rows={rows} empty="No transactions." cols={[
        { h: "Date", c: (p) => dateTime(p.createdAt) }, { h: "Reference", c: (p) => <>{p.reference}<span className="block text-xs text-slate-500">{p.receipt ?? p.providerRef?.replace("CLAIM:", "Claimed: ")}</span></> },
        { h: "Customer", c: (p) => p.customer.fullName }, { h: "For", c: (p) => p.order?.number ?? p.booking?.number ?? "Account / subscription" }, { h: "Method", c: (p) => PAYMENT_METHODS[p.method] },
        { h: "Amount", c: (p) => <>{money(p.amountCents)}{p.refundedCents > 0 && <span className="block text-xs text-red-600">−{money(p.refundedCents)}</span>}</> }, { h: "Status", c: (p) => <Badge s={p.status} /> },
        { h: "", c: (p) => <div className="flex flex-wrap justify-end gap-1">
          {p.status === "PENDING" && p.providerRef?.startsWith("CLAIM:") && me?.perms.includes("payments.record") && <><button className="btn-primary btn-sm" onClick={() => confirm(`Have you seen ${p.providerRef.slice(6)} for ${money(p.amountCents)} in the account statement?`) && a.run(() => api(`admin/payments/${p.id}/verify`, "POST", { approve: true }), "Verified")}>Verify</button><button className="btn-danger btn-sm" onClick={() => a.run(() => api(`admin/payments/${p.id}/verify`, "POST", { approve: false }), "Rejected")}>Reject</button></>}
          {p.status === "PENDING" && ["MPESA_STK", "CARD"].includes(p.method) && <button className="btn-ghost btn-sm" onClick={() => a.run(() => api(`payments/${p.id}/check`, "POST"), "Checked with provider")}>Check</button>}
          {["SUCCESS", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status) && <a className="btn-ghost btn-sm" target="_blank" href={`/api/documents/receipt/${p.id}`}>Receipt</a>}
          {["SUCCESS", "PARTIALLY_REFUNDED"].includes(p.status) && me?.perms.includes("refunds.process") && <button className="btn-danger btn-sm" onClick={() => setRefund(p)}>Refund</button>}
        </div> },
      ]} />
      {refund && <Modal title={`Refund ${refund.reference}`} onClose={() => setRefund(null)}><p className="mb-3 text-sm">Send the money first (M-Pesa reversal, bank transfer or cash), then record it here with its reference.</p><Form submit="Record refund" initial={{ amount: (refund.amountCents - refund.refundedCents) / 100 }} fields={[{ name: "amount", label: "Amount (KES)", type: "number", required: true }, { name: "externalRef", label: "Reversal / transfer reference", required: true }, { name: "reason", label: "Reason", required: true, full: true }]} onSubmit={async (v) => { await api(`admin/payments/${refund.id}/refund`, "POST", v); setRefund(null); reload(); }} /></Modal>}
    </>
  );
}
