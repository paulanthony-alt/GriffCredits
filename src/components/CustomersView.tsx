import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatCredits, MAX_TRANSACTION_CENTS, parseCreditsToCents, sanitizeCreditsInput } from "../money";
import { findSameName, nameCounts, nameKey } from "../names";
import { creditTotals } from "../totals";
import { adjustCredits, createCustomer, friendlyError, undoTransaction, updateCustomer, watchCustomers } from "../services";
import type { CreditTransaction, Customer } from "../types";
import TransactionList from "./TransactionList";

export default function CustomersView({ staffNames, isAdmin }: { staffNames: Map<string, string>; isAdmin: boolean }) {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  useEffect(() => watchCustomers(setCustomers, (e) => setError(friendlyError(e))), []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!customers) return [];
    return q
      ? customers.filter((c) => c.name.toLowerCase().includes(q) || c.notes.toLowerCase().includes(q))
      : customers;
  }, [customers, search]);

  const selected = customers?.find((c) => c.id === selectedId) ?? null;
  // Across all customers, not just the search results. Updates live as anyone loads or spends.
  const totals = useMemo(() => (customers ? creditTotals(customers) : null), [customers]);
  // How many customers share each name, so look-alikes can be flagged.
  const sameNames = useMemo(() => nameCounts(customers ?? []), [customers]);

  return (
    <main className="container split">
      {totals && (
        <section className="card totals-card" aria-live="polite">
          <div className="muted">Total credits out there</div>
          <div className="total-amount">{formatCredits(totals.outstandingCents)}</div>
          <div className="muted small">
            held by {totals.customersWithCredit} of {customers!.length} customer{customers!.length === 1 ? "" : "s"}
          </div>
          {isAdmin && <ReportButton staffNames={staffNames} />}
        </section>
      )}
      <section className="card">
        <div className="row spread">
          <h2>Customers</h2>
          <button className="primary" onClick={() => setShowAdd((v) => !v)}>
            {showAdd ? "Close" : "+ Add customer"}
          </button>
        </div>
        {showAdd && (
          <AddCustomerForm
            customers={customers ?? []}
            onDone={(id) => {
              setShowAdd(false);
              setSelectedId(id);
            }}
          />
        )}
        <input placeholder="Search customers…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {error && <p className="error">{error}</p>}
        {!customers && !error && <p className="muted">Loading…</p>}
        {customers?.length === 0 && <p className="muted">No customers yet. Add one to get started.</p>}
        <ul className="customer-list">
          {filtered.map((c) => (
            <li key={c.id}>
              <button className={c.id === selectedId ? "customer-row selected" : "customer-row"} onClick={() => setSelectedId(c.id)}>
                <span>
                  {c.name}
                  {c.notes && <span className="muted small"> · {c.notes}</span>}
                  {(sameNames.get(nameKey(c.name)) ?? 0) > 1 && (
                    <span className="dup-tag">{sameNames.get(nameKey(c.name))} with this name</span>
                  )}
                </span>
                <span className="customer-balance">{formatCredits(c.balanceCents)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        {selected ? (
          <CustomerDetail
            key={selected.id}
            customer={selected}
            customers={customers ?? []}
            staffNames={staffNames}
            onOpenCustomer={setSelectedId}
          />
        ) : (
          <p className="muted">Select a customer to load or spend credits.</p>
        )}
      </section>
    </main>
  );
}

function ReportButton({ staffNames }: { staffNames: Map<string, string> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    setBusy(true);
    setError("");
    try {
      // Loaded on demand: the PDF library is large and only admins use it.
      const { downloadReport } = await import("../report/download");
      await downloadReport(staffNames);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="ghost report-button" onClick={download} disabled={busy}>
        {busy ? "Preparing report…" : "Download report (PDF)"}
      </button>
      {error && <p className="error small">{error}</p>}
    </>
  );
}

function CustomerDetail({
  customer,
  customers,
  staffNames,
  onOpenCustomer,
}: {
  customer: Customer;
  customers: Customer[];
  staffNames: Map<string, string>;
  onOpenCustomer: (id: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState(false);

  async function apply(sign: 1 | -1, e?: FormEvent) {
    e?.preventDefault();
    const cents = parseCreditsToCents(amount);
    if (cents === null || cents <= 0) {
      setMessage({ ok: false, text: "Enter an amount like 15 or 15.65." });
      return;
    }
    if (cents > MAX_TRANSACTION_CENTS) {
      setMessage({ ok: false, text: `That's more than ${formatCredits(MAX_TRANSACTION_CENTS)} credits in one go. Check the amount.` });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await adjustCredits(customer.id, sign * cents, note);
      const shown = formatCredits(cents);
      setMessage({ ok: true, text: sign > 0 ? `Loaded ${shown} credits.` : `Took ${shown} credits.` });
      setAmount("");
      setNote("");
    } catch (err) {
      setMessage({ ok: false, text: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function undo(t: CreditTransaction) {
    const what = `${t.amountCents > 0 ? "+" : "−"}${formatCredits(Math.abs(t.amountCents))}${t.note ? ` (${t.note})` : ""}`;
    if (!confirm(`Undo ${what} for ${customer.name}? The amount goes back and the history keeps a record of the undo.`)) return;
    setMessage(null);
    try {
      await undoTransaction(customer.id, t.id);
      setMessage({ ok: true, text: `Undid ${what}.` });
    } catch (err) {
      setMessage({ ok: false, text: friendlyError(err) });
    }
  }

  return (
    <>
      <div className="row spread">
        <div>
          <h2>{customer.name}</h2>
          {customer.notes && <div className="muted">{customer.notes}</div>}
          <button className="link" onClick={() => setEditing((v) => !v)}>
            {editing ? "Cancel edit" : "Edit details"}
          </button>
        </div>
        <div className="balance-sm">
          {formatCredits(customer.balanceCents)}
          <div className="muted small">credits</div>
        </div>
      </div>

      {!editing && !customer.notes && findSameName(customers, customer.name, customer.id).length > 0 && (
        <div className="dup-warning" role="note">
          <strong>Another customer has the same name.</strong> Add a note so staff can tell them apart.{" "}
          <button className="link" onClick={() => setEditing(true)}>Add a note</button>
        </div>
      )}

      {editing && (
        <EditCustomerForm customer={customer} customers={customers} onOpen={onOpenCustomer} onDone={() => setEditing(false)} />
      )}

      <form className="adjust" onSubmit={(e) => apply(-1, e)}>
        <label>
          Credits
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(sanitizeCreditsInput(e.target.value))}
            placeholder="e.g. 15.65"
          />
        </label>
        <label>
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. 2 pints" />
        </label>
        <div className="row">
          <button type="submit" className="danger" disabled={busy}>Spend credits</button>
          <button type="button" className="success-btn" disabled={busy} onClick={() => apply(1)}>Load credits</button>
        </div>
        {message && <p className={message.ok ? "success" : "error"}>{message.text}</p>}
      </form>

      <h3>History</h3>
      <TransactionList customerId={customer.id} staffNames={staffNames} onUndo={undo} />
    </>
  );
}

/**
 * Shown when a name is already taken: lists the existing customers so staff can
 * open the right one, or tell the new person apart with a note.
 */
function SameNameWarning({ name, matches, onOpen }: { name: string; matches: Customer[]; onOpen?: (id: string) => void }) {
  return (
    <div className="dup-warning" role="alert">
      <strong>
        {matches.length === 1 ? "There's already a customer" : `There are already ${matches.length} customers`} named “{name.trim()}”.
      </strong>
      <ul className="dup-list">
        {matches.map((m) => (
          <li key={m.id}>
            <span>
              {m.name} <span className="muted">· {m.notes || "no notes"}</span>
            </span>
            <span className="dup-actions">
              <span className="customer-balance">{formatCredits(m.balanceCents)}</span>
              {onOpen && (
                <button type="button" className="ghost" onClick={() => onOpen(m.id)}>Open</button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="small">
        If this is a different person, add a note so staff can tell them apart (e.g. “phone ends 042”), then save again.
      </p>
    </div>
  );
}

/**
 * Duplicate-name check shared by the add and edit forms. The first save with a
 * name that's already taken shows the warning; saving again needs a note that
 * differs from the existing customers' notes.
 */
function useSameNameCheck(customers: Customer[], name: string, notes: string, excludeId?: string, unchangedName?: string) {
  const [warnedFor, setWarnedFor] = useState<string | null>(null);
  const key = nameKey(name);
  const matches = key && key !== (unchangedName ? nameKey(unchangedName) : null) ? findSameName(customers, name, excludeId) : [];
  const warned = matches.length > 0 && warnedFor === key;

  /** Returns an error to show, "warn" to show the warning first, or null to go ahead. */
  function check(): string | "warn" | null {
    if (matches.length === 0) return null;
    if (!warned) {
      setWarnedFor(key);
      return "warn";
    }
    const note = nameKey(notes);
    if (!note) return "Add a note so staff can tell this customer apart from the one(s) above.";
    if (matches.some((m) => nameKey(m.notes) === note)) return "That note is the same as an existing customer's. Use something that tells them apart.";
    return null;
  }
  return { matches, warned, check };
}

function AddCustomerForm({ customers, onDone }: { customers: Customer[]; onDone: (id: string) => void }) {
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const same = useSameNameCheck(customers, name, notes);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const problem = same.check();
    if (problem === "warn") return;
    if (problem) return setError(problem);
    setBusy(true);
    try {
      onDone(await createCustomer(name, notes));
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} required />
      </label>
      {same.warned && <SameNameWarning name={name} matches={same.matches} onOpen={onDone} />}
      <label>
        {same.warned ? "Note (required: how to tell them apart)" : "Notes (optional)"}
        <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} placeholder="e.g. darts team, phone ends 123" />
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Adding…" : same.warned ? "Add as a different person" : "Add customer"}
      </button>
    </form>
  );
}

function EditCustomerForm({
  customer,
  customers,
  onOpen,
  onDone,
}: {
  customer: Customer;
  customers: Customer[];
  onOpen: (id: string) => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(customer.name);
  const [notes, setNotes] = useState(customer.notes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only renaming triggers the check; adding a note to an existing look-alike doesn't.
  const same = useSameNameCheck(customers, name, notes, customer.id, customer.name);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const problem = same.check();
    if (problem === "warn") return;
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await updateCustomer(customer.id, name, notes);
      onDone();
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} required />
      </label>
      {same.warned && <SameNameWarning name={name} matches={same.matches} onOpen={onOpen} />}
      <label>
        {same.warned ? "Note (required: how to tell them apart)" : "Notes"}
        <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{same.warned ? "Save anyway" : "Save"}</button>
    </form>
  );
}
