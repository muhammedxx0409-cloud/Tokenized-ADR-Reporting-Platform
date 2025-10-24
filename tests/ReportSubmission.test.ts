// ReportSubmission.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { buffCV, uintCV, stringUtf8CV, someCV, noneCV, tupleCV, principalCV } from "@stacks/transactions";

const ERR_UNAUTHORIZED = 100;
const ERR_INVALID_DRUG_HASH = 101;
const ERR_INVALID_DESCRIPTION = 102;
const ERR_INVALID_SEVERITY = 103;
const ERR_REPORT_NOT_FOUND = 104;
const ERR_REPORT_EXISTS = 105;
const ERR_INVALID_EVIDENCE_HASH = 106;
const ERR_REPORT_CLOSED = 107;
const ERR_STATUS_TRANSITION = 108;

interface Report {
  reporter: string;
  "drug-hash": Buffer;
  description: string;
  severity: bigint;
  timestamp: bigint;
  status: string;
  "evidence-hash"?: Buffer;
  "report-hash": Buffer;
}

interface Result<T> {
  ok: boolean;
  value: T | number;
}

class ReportSubmissionMock {
  state: {
    nextReportId: bigint;
    submissionFee: bigint;
    platformWallet: string;
    reports: Map<bigint, Report>;
    reportByHash: Map<string, bigint>;
    reportsByReporter: Map<string, Set<bigint>>;
  } = {
    nextReportId: 0n,
    submissionFee: 500n,
    platformWallet: "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM",
    reports: new Map(),
    reportByHash: new Map(),
    reportsByReporter: new Map(),
  };

  blockHeight: bigint = 100n;
  caller: string = "ST1TEST";
  stxTransfers: Array<{ amount: bigint; from: string; to: string }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      nextReportId: 0n,
      submissionFee: 500n,
      platformWallet: "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM",
      reports: new Map(),
      reportByHash: new Map(),
      reportsByReporter: new Map(),
    };
    this.blockHeight = 100n;
    this.caller = "ST1TEST";
    this.stxTransfers = [];
  }

  private sha256(data: Buffer): Buffer {
    return Buffer.from(require("crypto").createHash("sha256").update(data).digest());
  }

  private computeReportHash(
    drugHash: Buffer,
    description: string,
    severity: bigint,
    evidenceHash: Buffer | null,
    reporter: string,
    timestamp: bigint
  ): Buffer {
    const parts = [
      drugHash,
      Buffer.from(description, "utf8"),
      Buffer.from(severity.toString(16).padStart(16, "0"), "hex"),
      evidenceHash || Buffer.alloc(0),
      Buffer.from(reporter.replace("ST", ""), "utf8"),
      Buffer.from(timestamp.toString(16).padStart(16, "0"), "hex"),
    ];
    return this.sha256(Buffer.concat(parts));
  }

  submitReport(
    drugHash: Buffer,
    description: string,
    severity: bigint,
    evidenceHash: Buffer | null
  ): Result<bigint> {
    if (drugHash.length !== 32) return { ok: false, value: ERR_INVALID_DRUG_HASH };
    if (description.length === 0 || description.length > 500) return { ok: false, value: ERR_INVALID_DESCRIPTION };
    if (![1n, 2n, 3n, 4n].includes(severity)) return { ok: false, value: ERR_INVALID_SEVERITY };
    if (evidenceHash && evidenceHash.length !== 32) return { ok: false, value: ERR_INVALID_EVIDENCE_HASH };

    const reportHash = this.computeReportHash(drugHash, description, severity, evidenceHash, this.caller, this.blockHeight);
    const hashKey = reportHash.toString("hex");
    if (this.state.reportByHash.has(hashKey)) return { ok: false, value: ERR_REPORT_EXISTS };

    this.stxTransfers.push({ amount: this.state.submissionFee, from: this.caller, to: this.state.platformWallet });

    const reportId = this.state.nextReportId;
    const report: Report = {
      reporter: this.caller,
      "drug-hash": drugHash,
      description,
      severity,
      timestamp: this.blockHeight,
      status: "pending",
      "evidence-hash": evidenceHash || undefined,
      "report-hash": reportHash,
    };

    this.state.reports.set(reportId, report);
    this.state.reportByHash.set(hashKey, reportId);
    if (!this.state.reportsByReporter.has(this.caller)) {
      this.state.reportsByReporter.set(this.caller, new Set());
    }
    this.state.reportsByReporter.get(this.caller)!.add(reportId);
    this.state.nextReportId++;
    return { ok: true, value: reportId };
  }

  getReport(id: bigint): Report | null {
    return this.state.reports.get(id) || null;
  }

  getReportByHash(hash: Buffer): bigint | null {
    return this.state.reportByHash.get(hash.toString("hex")) || null;
  }

  getNextReportId(): Result<bigint> {
    return { ok: true, value: this.state.nextReportId };
  }

  getSubmissionFee(): Result<bigint> {
    return { ok: true, value: this.state.submissionFee };
  }

  closeReport(reportId: bigint): Result<boolean> {
    const report = this.state.reports.get(reportId);
    if (!report) return { ok: false, value: ERR_REPORT_NOT_FOUND };
    if (report.reporter !== this.caller) return { ok: false, value: ERR_UNAUTHORIZED };
    if (report.status === "closed") return { ok: false, value: ERR_REPORT_CLOSED };
    this.state.reports.set(reportId, { ...report, status: "closed" });
    return { ok: true, value: true };
  }

  updateReportStatus(reportId: bigint, newStatus: string): Result<boolean> {
    const report = this.state.reports.get(reportId);
    if (!report) return { ok: false, value: ERR_REPORT_NOT_FOUND };
    if (report.reporter !== this.caller) return { ok: false, value: ERR_UNAUTHORIZED };
    if (!["pending", "validated", "rejected", "closed"].includes(newStatus)) return { ok: false, value: ERR_STATUS_TRANSITION };
    if (report.status === "closed") return { ok: false, value: ERR_REPORT_CLOSED };
    this.state.reports.set(reportId, { ...report, status: newStatus });
    return { ok: true, value: true };
  }

  setSubmissionFee(newFee: bigint): Result<boolean> {
    if (this.caller !== this.state.platformWallet) return { ok: false, value: ERR_UNAUTHORIZED };
    this.state.submissionFee = newFee;
    return { ok: true, value: true };
  }

  setPlatformWallet(newWallet: string): Result<boolean> {
    if (this.caller !== this.state.platformWallet) return { ok: false, value: ERR_UNAUTHORIZED };
    this.state.platformWallet = newWallet;
    return { ok: true, value: true };
  }
}

describe("ReportSubmission", () => {
  let contract: ReportSubmissionMock;

  beforeEach(() => {
    contract = new ReportSubmissionMock();
    contract.reset();
  });

  it("submits a valid report successfully", () => {
    const drugHash = Buffer.alloc(32, 1);
    const result = contract.submitReport(drugHash, "Headache after taking DrugX", 2n, null);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0n);

    const report = contract.getReport(0n);
    expect(report?.description).toBe("Headache after taking DrugX");
    expect(report?.severity).toBe(2n);
    expect(report?.status).toBe("pending");
    expect(contract.stxTransfers).toEqual([{ amount: 500n, from: "ST1TEST", to: "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM" }]);
  });

  it("rejects duplicate report by hash", () => {
    const drugHash = Buffer.alloc(32, 2);
    contract.submitReport(drugHash, "Nausea from DrugY", 3n, null);
    const result = contract.submitReport(drugHash, "Nausea from DrugY", 3n, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_REPORT_EXISTS);
  });

  it("rejects invalid drug hash length", () => {
    const drugHash = Buffer.alloc(31, 3);
    const result = contract.submitReport(drugHash, "Valid desc", 1n, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_DRUG_HASH);
  });

  it("rejects empty description", () => {
    const drugHash = Buffer.alloc(32, 4);
    const result = contract.submitReport(drugHash, "", 1n, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_DESCRIPTION);
  });

  it("rejects invalid severity", () => {
    const drugHash = Buffer.alloc(32, 5);
    const result = contract.submitReport(drugHash, "Valid", 5n, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_SEVERITY);
  });

  it("closes report by reporter", () => {
    const drugHash = Buffer.alloc(32, 6);
    contract.submitReport(drugHash, "Valid", 1n, null);
    const result = contract.closeReport(0n);
    expect(result.ok).toBe(true);
    const report = contract.getReport(0n);
    expect(report?.status).toBe("closed");
  });

  it("rejects closing by non-reporter", () => {
    const drugHash = Buffer.alloc(32, 7);
    contract.submitReport(drugHash, "Valid", 1n, null);
    contract.caller = "ST2OTHER";
    const result = contract.closeReport(0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UNAUTHORIZED);
  });

  it("updates status correctly", () => {
    const drugHash = Buffer.alloc(32, 8);
    contract.submitReport(drugHash, "Valid", 1n, null);
    const result = contract.updateReportStatus(0n, "validated");
    expect(result.ok).toBe(true);
    const report = contract.getReport(0n);
    expect(report?.status).toBe("validated");
  });

  it("rejects invalid status transition", () => {
    const drugHash = Buffer.alloc(32, 9);
    contract.submitReport(drugHash, "Valid", 1n, null);
    const result = contract.updateReportStatus(0n, "invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_STATUS_TRANSITION);
  });

  it("sets submission fee by platform wallet", () => {
    contract.caller = contract.state.platformWallet;
    const result = contract.setSubmissionFee(1000n);
    expect(result.ok).toBe(true);
    expect(contract.state.submissionFee).toBe(1000n);
  });

  it("rejects fee change by non-wallet", () => {
    const result = contract.setSubmissionFee(1000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UNAUTHORIZED);
  });

  it("returns correct next report ID", () => {
    const drugHash = Buffer.alloc(32, 10);
    contract.submitReport(drugHash, "Valid", 1n, null);
    const result = contract.getNextReportId();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1n);
  });
})