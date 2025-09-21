import { describe, it, expect, beforeEach } from 'vitest';
import { Clarinet, Tx, Chain, Account, types } from '@hirosystems/clarinet-js';

const CONTRACT_NAME = 'iot-micropayment-network';

describe('IoT Micropayment Network Tests', () => {
  let chain;
  let accounts;
  let deployer, device1, device2;

  beforeEach(() => {
    const clarinet = new Clarinet();
    chain = clarinet.createEmptyChain();
    accounts = clarinet.getAccounts();
    deployer = accounts.get('deployer');
    device1 = accounts.get('wallet_1');
    device2 = accounts.get('wallet_2');
  });

  describe('Device Registration', () => {
    it('should register a new IoT device', () => {
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('temperature-sensor')],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.ok(types.bool(true)));
    });

    it('should check if device is registered', () => {
      // Register device first
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('humidity-sensor')],
          device1.address
        )
      ]);

      // Check registration
      const result = chain.callReadOnlyFn(
        CONTRACT_NAME,
        'is-device-registered',
        [types.principal(device1.address)],
        deployer.address
      );

      expect(result.result).toEqual(types.bool(true));
    });

    it('should get device information', () => {
      // Register device first
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('motion-sensor')],
          device1.address
        )
      ]);

      // Get device info
      const result = chain.callReadOnlyFn(
        CONTRACT_NAME,
        'get-device',
        [types.principal(device1.address)],
        deployer.address
      );

      expect(result.result).toEqual(
        types.some(
          types.tuple({
            'device-type': types.ascii('motion-sensor'),
            'is-active': types.bool(true),
            'reputation-score': types.uint(100),
            'total-transactions': types.uint(0)
          })
        )
      );
    });
  });

  describe('Balance Management', () => {
    beforeEach(() => {
      // Register devices before each test
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('sensor')],
          device1.address
        ),
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('actuator')],
          device2.address
        )
      ]);
    });

    it('should deposit funds to device balance', () => {
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'deposit-funds',
          [types.uint(1000000)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.ok(types.uint(1000000)));
    });

    it('should check device balance after deposit', () => {
      // Deposit funds
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'deposit-funds',
          [types.uint(500000)],
          device1.address
        )
      ]);

      // Check balance
      const result = chain.callReadOnlyFn(
        CONTRACT_NAME,
        'get-device-balance',
        [types.principal(device1.address)],
        deployer.address
      );

      expect(result.result).toEqual(types.uint(500000));
    });

    it('should withdraw funds from device balance', () => {
      // Deposit first
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'deposit-funds',
          [types.uint(1000000)],
          device1.address
        )
      ]);

      // Withdraw
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'withdraw-funds',
          [types.uint(300000)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.ok(types.uint(300000)));

      // Check remaining balance
      const result = chain.callReadOnlyFn(
        CONTRACT_NAME,
        'get-device-balance',
        [types.principal(device1.address)],
        deployer.address
      );

      expect(result.result).toEqual(types.uint(700000));
    });
  });

  describe('Payment Channels', () => {
    beforeEach(() => {
      // Register devices and deposit funds
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('payer-device')],
          device1.address
        ),
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('payee-device')],
          device2.address
        )
      ]);

      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'deposit-funds',
          [types.uint(1000000)],
          device1.address
        )
      ]);
    });

    it('should open a payment channel', () => {
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'open-payment-channel',
          [types.principal(device2.address), types.uint(100000)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.ok(types.uint(1)));
    });

    it('should execute a micropayment', () => {
      // Open channel first
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'open-payment-channel',
          [types.principal(device2.address), types.uint(100000)],
          device1.address
        )
      ]);

      // Execute micropayment
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'execute-micropayment',
          [types.uint(1), types.uint(5000), types.uint(1)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.ok(types.uint(5000)));

      // Check payee balance increased
      const payeeBalance = chain.callReadOnlyFn(
        CONTRACT_NAME,
        'get-device-balance',
        [types.principal(device2.address)],
        deployer.address
      );

      expect(payeeBalance.result).toEqual(types.uint(5000));
    });

    it('should get payment channel information', () => {
      // Open channel
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'open-payment-channel',
          [types.principal(device2.address), types.uint(50000)],
          device1.address
        )
      ]);

      // Get channel info
      const result = chain.callReadOnlyFn(
        CONTRACT_NAME,
        'get-payment-channel',
        [types.uint(1)],
        deployer.address
      );

      const channelInfo = result.result;
      expect(channelInfo).toBeTypeOf('object');
      // Check that channel exists and has expected structure
      expect(channelInfo.type).toBe(9); // some type
    });

    it('should close a payment channel', () => {
      // Open channel and execute payment
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'open-payment-channel',
          [types.principal(device2.address), types.uint(100000)],
          device1.address
        )
      ]);

      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'execute-micropayment',
          [types.uint(1), types.uint(30000), types.uint(1)],
          device1.address
        )
      ]);

      // Close channel
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'close-payment-channel',
          [types.uint(1)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.ok(types.uint(70000)));
    });
  });

  describe('Error Handling', () => {
    it('should fail to deposit with zero amount', () => {
      // Register device first
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('test-device')],
          device1.address
        )
      ]);

      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'deposit-funds',
          [types.uint(0)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.err(types.uint(102))); // err-invalid-amount
    });

    it('should fail to withdraw more than balance', () => {
      // Register and deposit
      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'register-device',
          [types.ascii('test-device')],
          device1.address
        )
      ]);

      chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'deposit-funds',
          [types.uint(1000)],
          device1.address
        )
      ]);

      // Try to withdraw more
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'withdraw-funds',
          [types.uint(2000)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.err(types.uint(101))); // err-insufficient-balance
    });

    it('should fail micropayment on non-existent channel', () => {
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'execute-micropayment',
          [types.uint(999), types.uint(1000), types.uint(1)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.err(types.uint(103))); // err-channel-not-found
    });
  });

  describe('Administrative Functions', () => {
    it('should set network fee rate as contract owner', () => {
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'set-network-fee-rate',
          [types.uint(200)], // 2%
          deployer.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.ok(types.uint(200)));

      // Check fee rate was updated
      const result = chain.callReadOnlyFn(
        CONTRACT_NAME,
        'get-network-fee-rate',
        [],
        deployer.address
      );

      expect(result.result).toEqual(types.uint(200));
    });

    it('should fail to set fee rate as non-owner', () => {
      const block = chain.mineBlock([
        Tx.contractCall(
          CONTRACT_NAME,
          'set-network-fee-rate',
          [types.uint(300)],
          device1.address
        )
      ]);

      expect(block.receipts[0].result).toEqual(types.err(types.uint(100))); // err-not-authorized
    });
  });
});