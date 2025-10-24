;; ReportSubmission.clar
(define-constant ERR-UNAUTHORIZED u100)
(define-constant ERR-INVALID-DRUG-HASH u101)
(define-constant ERR-INVALID-DESCRIPTION u102)
(define-constant ERR-INVALID-SEVERITY u103)
(define-constant ERR-REPORT-NOT-FOUND u104)
(define-constant ERR-REPORT-EXISTS u105)
(define-constant ERR-INVALID-EVIDENCE-HASH u106)
(define-constant ERR-REPORT-CLOSED u107)
(define-constant ERR-STATUS-TRANSITION u108)

(define-constant SEVERITY-MILD u1)
(define-constant SEVERITY-MODERATE u2)
(define-constant SEVERITY-SEVERE u3)
(define-constant SEVERITY-LIFE-THREATENING u4)

(define-data-var next-report-id uint u0)
(define-data-var submission-fee uint u500)
(define-data-var platform-wallet principal 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM)

(define-map reports
  uint
  {
    reporter: principal,
    drug-hash: (buff 32),
    description: (string-utf8 500),
    severity: uint,
    timestamp: uint,
    status: (string-ascii 20),
    evidence-hash: (optional (buff 32)),
    report-hash: (buff 32)
  }
)

(define-map report-by-hash (buff 32) uint)
(define-map reports-by-reporter { reporter: principal, report-id: uint } bool)

(define-read-only (get-report (id uint))
  (map-get? reports id)
)

(define-read-only (get-report-by-hash (hash (buff 32)))
  (map-get? report-by-hash hash)
)

(define-read-only (get-next-report-id)
  (ok (var-get next-report-id))
)

(define-read-only (get-submission-fee)
  (ok (var-get submission-fee))
)

(define-read-only (is-report-closed (id uint))
  (match (map-get? reports id)
    report (is-eq (get status report) "closed")
    false
  )
)

(define-private (validate-drug-hash (hash (buff 32)))
  (if (is-eq (len hash) u32)
      (ok true)
      (err ERR-INVALID-DRUG-HASH))
)

(define-private (validate-description (desc (string-utf8 500)))
  (let ((length (len desc)))
    (if (and (> length u0) (<= length u500))
        (ok true)
        (err ERR-INVALID-DESCRIPTION))
  )
)

(define-private (validate-severity (severity uint))
  (if (or (is-eq severity SEVERITY-MILD)
          (is-eq severity SEVERITY-MODERATE)
          (is-eq severity SEVERITY-SEVERE)
          (is-eq severity SEVERITY-LIFE-THREATENING))
      (ok true)
      (err ERR-INVALID-SEVERITY))
)

(define-private (validate-evidence-hash (hash (optional (buff 32))))
  (match hash
    h (if (is-eq (len h) u32) (ok true) (err ERR-INVALID-EVIDENCE-HASH))
    (ok true))
)

(define-private (compute-report-hash
  (drug-hash (buff 32))
  (description (string-utf8 500))
  (severity uint)
  (evidence-hash (optional (buff 32)))
  (reporter principal)
  (timestamp uint))
  (sha256 (concat (concat (concat (concat (concat drug-hash (unwrap-panic (to-consensus-buff? description)))
                                          (unwrap-panic (to-consensus-buff? severity)))
                                  (match evidence-hash e e 0x))
                          (unwrap-panic (to-consensus-buff? reporter)))
                  (unwrap-panic (to-consensus-buff? timestamp))))
)

(define-public (submit-report
  (drug-hash (buff 32))
  (description (string-utf8 500))
  (severity uint)
  (evidence-hash (optional (buff 32))))
  (let (
    (report-id (+ (var-get next-report-id) u1))
    (reporter tx-sender)
    (timestamp block-height)
    (report-hash (compute-report-hash drug-hash description severity evidence-hash reporter timestamp)))
    (try! (validate-drug-hash drug-hash))
    (try! (validate-description description))
    (try! (validate-severity severity))
    (try! (validate-evidence-hash evidence-hash))
    (asserts! (is-none (map-get? report-by-hash report-hash)) (err ERR-REPORT-EXISTS))
    (try! (stx-transfer? (var-get submission-fee) tx-sender (var-get platform-wallet)))
    (map-insert reports { report-id: report-id }
      {
        reporter: reporter,
        drug-hash: drug-hash,
        description: description,
        severity: severity,
        timestamp: timestamp,
        status: "pending",
        evidence-hash: evidence-hash,
        report-hash: report-hash
      }
    )
    (map-insert report-by-hash { report-hash: report-hash } report-id)
    (map-insert reports-by-reporter { reporter: reporter, report-id: report-id } true)
    (var-set next-report-id report-id)
    (print { event: "report-submitted", id: report-id, hash: report-hash, reporter: reporter })
    (ok report-id)
  )
)

(define-public (close-report (report-id uint))
  (let ((report (unwrap! (map-get? reports report-id) (err ERR-REPORT-NOT-FOUND))))
    (asserts! (is-eq (get reporter report) tx-sender) (err ERR-UNAUTHORIZED))
    (asserts! (not (is-eq (get status report) "closed")) (err ERR-REPORT-CLOSED))
    (map-set reports report-id
      (merge report { status: "closed" })
    )
    (print { event: "report-closed", id: report-id, reporter: tx-sender })
    (ok true)
  )
)

(define-public (update-report-status (report-id uint) (new-status (string-ascii 20)))
  (let ((report (unwrap! (map-get? reports report-id) (err ERR-REPORT-NOT-FOUND))))
    (asserts! (is-eq (get reporter report) tx-sender) (err ERR-UNAUTHORIZED))
    (asserts! (or (is-eq new-status "pending") (is-eq new-status "validated") (is-eq new-status "rejected") (is-eq new-status "closed"))
              (err ERR-STATUS-TRANSITION))
    (asserts! (not (is-eq (get status report) "closed")) (err ERR-REPORT-CLOSED))
    (map-set reports report-id
      (merge report { status: new-status })
    )
    (print { event: "status-updated", id: report-id, status: new-status })
    (ok true)
  )
)

(define-public (set-submission-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (var-get platform-wallet)) (err ERR-UNAUTHORIZED))
    (var-set submission-fee new-fee)
    (ok true)
  )
)

(define-public (set-platform-wallet (new-wallet principal))
  (begin
    (asserts! (is-eq tx-sender (var-get platform-wallet)) (err ERR-UNAUTHORIZED))
    (var-set platform-wallet new-wallet)
    (ok true)
  )
)