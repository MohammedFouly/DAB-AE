// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * HealthcareLedger
 * ----------------
 * Represents the on-chain activity of a blockchain-based healthcare system.
 * Real participants (hospital systems, pharmacies, labs, insurers) submit
 * transactions here; each submission emits a TransactionSubmitted event that
 * the DAB-AE detector subscribes to off-chain.
 *
 * The 8 behavioural features are the same schema the trained model expects.
 * They are carried as fixed-point integers scaled by 1e3 to preserve two or
 * three decimals on-chain (e.g. txMetadataDrift 0.615 -> 615). The listener
 * divides by 1e3 before scoring.
 *
 * This is the "genuine on-chain event source" that replaces the off-chain
 * NetworkSimulator: the detector reacts to real emitted logs, not to a JS timer.
 */
contract HealthcareLedger {
    uint256 public constant FSCALE = 1e3;

    struct Tx {
        bytes32 deviceId;
        uint32 telemetryVolume;
        uint32 accessFrequency;
        uint32 cpuUtilization;        // whole %, no scale
        uint32 txMetadataDrift;       // scaled 1e3
        uint32 geoDistance;
        uint32 issuerValidatorOverlap;// scaled 1e3
        uint32 sequenceConsistency;   // scaled 1e3
        uint32 contractCallDepth;
        uint256 timestamp;
        address submitter;
    }

    Tx[] public txs;

    event TransactionSubmitted(
        uint256 indexed txId,
        bytes32 indexed deviceId,
        uint32 telemetryVolume,
        uint32 accessFrequency,
        uint32 cpuUtilization,
        uint32 txMetadataDrift,
        uint32 geoDistance,
        uint32 issuerValidatorOverlap,
        uint32 sequenceConsistency,
        uint32 contractCallDepth,
        uint256 timestamp
    );

    /// Submit a healthcare transaction to the ledger (emits an on-chain event).
    function submitTransaction(
        bytes32 deviceId,
        uint32 telemetryVolume,
        uint32 accessFrequency,
        uint32 cpuUtilization,
        uint32 txMetadataDrift,
        uint32 geoDistance,
        uint32 issuerValidatorOverlap,
        uint32 sequenceConsistency,
        uint32 contractCallDepth
    ) external returns (uint256 txId) {
        txs.push(Tx({
            deviceId: deviceId,
            telemetryVolume: telemetryVolume,
            accessFrequency: accessFrequency,
            cpuUtilization: cpuUtilization,
            txMetadataDrift: txMetadataDrift,
            geoDistance: geoDistance,
            issuerValidatorOverlap: issuerValidatorOverlap,
            sequenceConsistency: sequenceConsistency,
            contractCallDepth: contractCallDepth,
            timestamp: block.timestamp,
            submitter: msg.sender
        }));
        txId = txs.length - 1;
        emit TransactionSubmitted(
            txId, deviceId, telemetryVolume, accessFrequency, cpuUtilization,
            txMetadataDrift, geoDistance, issuerValidatorOverlap,
            sequenceConsistency, contractCallDepth, block.timestamp
        );
    }

    function total() external view returns (uint256) {
        return txs.length;
    }
}
