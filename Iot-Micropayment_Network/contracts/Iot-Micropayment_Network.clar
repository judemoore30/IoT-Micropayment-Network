;; IoT Micropayment Network Smart Contract
;; Enables low-cost, high-frequency micropayments between IoT devices

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-not-authorized (err u100))
(define-constant err-insufficient-balance (err u101))
(define-constant err-invalid-amount (err u102))
(define-constant err-channel-not-found (err u103))
(define-constant err-channel-already-exists (err u104))
(define-constant err-invalid-nonce (err u105))
(define-constant err-channel-closed (err u106))
(define-constant err-invalid-signature (err u107))
(define-constant err-device-not-registered (err u108))

;; Data Variables
(define-data-var next-channel-id uint u1)
(define-data-var network-fee-rate uint u100) ;; 1% = 100 basis points

;; Data Maps

;; Device registry
(define-map devices
  principal
  {
    device-type: (string-ascii 32),
    is-active: bool,
    reputation-score: uint,
    total-transactions: uint
  }
)

;; Payment channels between devices
(define-map payment-channels
  uint ;; channel-id
  {
    payer: principal,
    payee: principal,
    balance: uint,
    nonce: uint,
    is-open: bool,
    created-at: uint,
    last-update: uint
  }
)

;; Device balances for micropayments
(define-map device-balances
  principal
  uint
)

;; Transaction history for auditing
(define-map transaction-log
  {device: principal, nonce: uint}
  {
    amount: uint,
    counterparty: principal,
    timestamp: uint,
    channel-id: uint
  }
)

;; Pending settlements
(define-map pending-settlements
  uint ;; channel-id
  {
    amount: uint,
    nonce: uint,
    signature: (buff 65),
    initiated-at: uint
  }
)

;; Read-only functions

;; Get device information
(define-read-only (get-device (device principal))
  (map-get? devices device)
)

;; Get device balance
(define-read-only (get-device-balance (device principal))
  (default-to u0 (map-get? device-balances device))
)

;; Get payment channel info
(define-read-only (get-payment-channel (channel-id uint))
  (map-get? payment-channels channel-id)
)

;; Get transaction from log
(define-read-only (get-transaction (device principal) (nonce uint))
  (map-get? transaction-log {device: device, nonce: nonce})
)

;; Check if device is registered
(define-read-only (is-device-registered (device principal))
  (match (map-get? devices device)
    device-info (get is-active device-info)
    false
  )
)

;; Get network fee rate
(define-read-only (get-network-fee-rate)
  (var-get network-fee-rate)
)

;; Public functions

;; Register IoT device
(define-public (register-device (device-type (string-ascii 32)))
  (let
    (
      (device tx-sender)
    )
    (asserts! (is-none (map-get? devices device)) err-device-not-registered)
    (map-set devices device {
      device-type: device-type,
      is-active: true,
      reputation-score: u100,
      total-transactions: u0
    })
    (ok true)
  )
)

;; Deposit funds to device balance
(define-public (deposit-funds (amount uint))
  (let
    (
      (device tx-sender)
      (current-balance (get-device-balance device))
    )
    (asserts! (> amount u0) err-invalid-amount)
    (asserts! (is-device-registered device) err-device-not-registered)
    (try! (stx-transfer? amount device (as-contract tx-sender)))
    (map-set device-balances device (+ current-balance amount))
    (ok amount)
  )
)

;; Withdraw funds from device balance
(define-public (withdraw-funds (amount uint))
  (let
    (
      (device tx-sender)
      (current-balance (get-device-balance device))
    )
    (asserts! (> amount u0) err-invalid-amount)
    (asserts! (>= current-balance amount) err-insufficient-balance)
    (asserts! (is-device-registered device) err-device-not-registered)
    (try! (as-contract (stx-transfer? amount tx-sender device)))
    (map-set device-balances device (- current-balance amount))
    (ok amount)
  )
)

;; Open payment channel between two devices
(define-public (open-payment-channel (payee principal) (initial-balance uint))
  (let
    (
      (payer tx-sender)
      (channel-id (var-get next-channel-id))
      (payer-balance (get-device-balance payer))
      (current-time (unwrap-panic (get-stacks-block-info? time u1)))
    )
    (asserts! (is-device-registered payer) err-device-not-registered)
    (asserts! (is-device-registered payee) err-device-not-registered)
    (asserts! (> initial-balance u0) err-invalid-amount)
    (asserts! (>= payer-balance initial-balance) err-insufficient-balance)
    (asserts! (not (is-eq payer payee)) err-not-authorized)
    
    ;; Create channel
    (map-set payment-channels channel-id {
      payer: payer,
      payee: payee,
      balance: initial-balance,
      nonce: u0,
      is-open: true,
      created-at: current-time,
      last-update: current-time
    })
    
    ;; Deduct balance from payer
    (map-set device-balances payer (- payer-balance initial-balance))
    
    ;; Increment channel counter
    (var-set next-channel-id (+ channel-id u1))
    
    (ok channel-id)
  )
)

;; Execute micropayment through channel
(define-public (execute-micropayment (channel-id uint) (amount uint) (new-nonce uint))
  (let
    (
      (sender tx-sender)
      (channel (unwrap! (map-get? payment-channels channel-id) err-channel-not-found))
      (current-time (unwrap-panic (get-stacks-block-info? time u1)))
    )
    (asserts! (get is-open channel) err-channel-closed)
    (asserts! (is-eq sender (get payer channel)) err-not-authorized)
    (asserts! (> amount u0) err-invalid-amount)
    (asserts! (>= (get balance channel) amount) err-insufficient-balance)
    (asserts! (> new-nonce (get nonce channel)) err-invalid-nonce)
    
    ;; Update channel
    (map-set payment-channels channel-id (merge channel {
      balance: (- (get balance channel) amount),
      nonce: new-nonce,
      last-update: current-time
    }))
    
    ;; Add to payee balance
    (let
      ((payee-balance (get-device-balance (get payee channel))))
      (map-set device-balances (get payee channel) (+ payee-balance amount))
    )
    
    ;; Log transaction
    (map-set transaction-log 
      {device: sender, nonce: new-nonce}
      {
        amount: amount,
        counterparty: (get payee channel),
        timestamp: current-time,
        channel-id: channel-id
      }
    )
    
    ;; Update device stats
    (update-device-stats sender)
    (update-device-stats (get payee channel))
    
    (ok amount)
  )
)

;; Close payment channel
(define-public (close-payment-channel (channel-id uint))
  (let
    (
      (sender tx-sender)
      (channel (unwrap! (map-get? payment-channels channel-id) err-channel-not-found))
      (remaining-balance (get balance channel))
    )
    (asserts! (get is-open channel) err-channel-closed)
    (asserts! (or (is-eq sender (get payer channel)) 
                  (is-eq sender (get payee channel))) err-not-authorized)
    
    ;; Return remaining balance to payer
    (if (> remaining-balance u0)
      (let
        ((payer-balance (get-device-balance (get payer channel))))
        (map-set device-balances (get payer channel) (+ payer-balance remaining-balance))
      )
      true
    )
    
    ;; Close channel
    (map-set payment-channels channel-id (merge channel {
      is-open: false,
      balance: u0
    }))
    
    (ok remaining-balance)
  )
)

;; Batch micropayment for IoT sensors
(define-public (batch-micropayment (payments (list 10 {channel-id: uint, amount: uint, nonce: uint})))
  (let
    (
      (sender tx-sender)
    )
    (asserts! (is-device-registered sender) err-device-not-registered)
    (ok (map process-single-payment payments))
  )
)

;; Private functions

;; Process single payment in batch
(define-private (process-single-payment (payment {channel-id: uint, amount: uint, nonce: uint}))
  (execute-micropayment 
    (get channel-id payment) 
    (get amount payment) 
    (get nonce payment)
  )
)

;; Update device statistics
(define-private (update-device-stats (device principal))
  (match (map-get? devices device)
    device-info
    (let
      ((new-reputation (+ (get reputation-score device-info) u1)))
      (map-set devices device (merge device-info {
        total-transactions: (+ (get total-transactions device-info) u1),
        reputation-score: (if (> new-reputation u1000) u1000 new-reputation)
      }))
    )
    false
  )
)

;; Calculate network fee
(define-private (calculate-fee (amount uint))
  (/ (* amount (var-get network-fee-rate)) u10000)
)

;; Admin functions

;; Update network fee rate (only contract owner)
(define-public (set-network-fee-rate (new-rate uint))
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-not-authorized)
    (asserts! (<= new-rate u1000) err-invalid-amount) ;; Max 10%
    (var-set network-fee-rate new-rate)
    (ok new-rate)
  )
)

;; Emergency pause device (only contract owner)
(define-public (pause-device (device principal))
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-not-authorized)
    (match (map-get? devices device)
      device-info
      (begin
        (map-set devices device (merge device-info {is-active: false}))
        (ok true)
      )
      err-device-not-registered
    )
  )
)

;; Reactivate device (only contract owner)
(define-public (reactivate-device (device principal))
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-not-authorized)
    (match (map-get? devices device)
      device-info
      (begin
        (map-set devices device (merge device-info {is-active: true}))
        (ok true)
      )
      err-device-not-registered
    )
  )
)