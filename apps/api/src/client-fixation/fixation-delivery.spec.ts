import { fixationDeliveryConfirmed, isNonBlockingArchive, publicFixationDelivery } from "./fixation-delivery";

describe("delivery evidence", () => {
  const lead = { version: 1, kind: "LEAD", state: "CONFIRMED", leadId: 123, confirmedAt: "2026-11-20T10:00:00Z" };
  it("requires the recorded link, valid confirmation time and task id when review is required", () => {
    expect(fixationDeliveryConfirmed({ amoLeadId: 123n, amoDelivery: lead })).toBe(true);
    for (const client of [
      { amoLeadId: 124n, amoDelivery: lead },
      { amoLeadId: 123n, amoDelivery: { ...lead, confirmedAt: "invalid" } },
      { amoLeadId: 123n, amoDelivery: { ...lead, reviewRequired: true } },
      { amoDelivery: { ...lead, kind: "REVIEW_TASK" } },
    ]) {
      expect(fixationDeliveryConfirmed(client)).toBe(false);
      expect(publicFixationDelivery(client)?.state).toBe("UNCERTAIN");
    }
  });
  it("keeps foreign CRM ids and failure details out of broker delivery views", () => {
    expect(publicFixationDelivery({ amoDelivery: { ...lead, kind: "REVIEW_TASK", taskId: 444, errorCode: "private", previousLeadId: 555 } })).toEqual({ version: 1, kind: "REVIEW_TASK", state: "CONFIRMED", confirmedAt: lead.confirmedAt });
  });
  it("preserves real fixations and paid deals even on imported archive rows", () => {
    const archive = { comment: "[old-cabinet:synthetic]", uniquenessStatus: "REJECTED", fixationStatus: "NOT_FIXED", deals: [] };
    expect(isNonBlockingArchive(archive)).toBe(true);
    expect(isNonBlockingArchive({ ...archive, fixationStatus: "FIXED" })).toBe(false);
    expect(isNonBlockingArchive({ ...archive, deals: [{ status: "COMMISSION_PAID" }] })).toBe(false);
    expect(isNonBlockingArchive({ ...archive, comment: null })).toBe(false);
  });
});
