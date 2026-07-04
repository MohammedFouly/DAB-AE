// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * DAB-AE Behavioural Enforcement Suite
 * ------------------------------------
 * On-chain realisation of the three smart contracts described in Section 6 of:
 *   "DAB-AE: An Innovative Model to Detect Abnormal Behaviors utilizing
 *    Quantum-inspired Cognitive Processing and Autonomous Enforcement
 *    through Smart Contracts in Blockchain based Healthcare System."
 *
 *   1. DetectionRegistry   — append-only, tamper-proof log of anomalies (Eq.17)
 *   2. EnforcementManager  — autonomous response policy (LogOnly … IsolateAndNotify)
 *   3. AdaptiveLearning    — validator consensus -> federated model update trigger
 *
 * Scores are passed as fixed-point integers scaled by 1e4
 * (e.g. an anomaly score S = 0.9567 is submitted as 9567).
 */

contract DetectionRegistry {
    uint256 public constant SCALE = 1e4;

    struct Detection {
        uint256 anomalyScore;   // S scaled by 1e4
        bytes32 evidenceHash;   // HashE = SHA-256 / keccak of evidence package E
        bytes32 deviceId;       // affected network entity
        uint256 timestamp;      // block time t
        address reporter;       // node that submitted the detection
    }

    Detection[] public detections;
    uint256 public dynamicThreshold = 5000; // θ(t) = 0.50 by default

    event DetectionLogged(
        uint256 indexed id,
        bytes32 indexed deviceId,
        uint256 anomalyScore,
        bytes32 evidenceHash,
        uint256 timestamp
    );

    /// DetectionRegistry.logDetection(S, HashE, DeviceID, t)  — Eq.17
    function logDetection(
        uint256 anomalyScore,
        bytes32 evidenceHash,
        bytes32 deviceId
    ) external returns (uint256 id) {
        require(anomalyScore >= dynamicThreshold, "below dynamic threshold");
        detections.push(Detection({
            anomalyScore: anomalyScore,
            evidenceHash: evidenceHash,
            deviceId: deviceId,
            timestamp: block.timestamp,
            reporter: msg.sender
        }));
        id = detections.length - 1;
        emit DetectionLogged(id, deviceId, anomalyScore, evidenceHash, block.timestamp);
    }

    function setThreshold(uint256 newThreshold) external {
        require(newThreshold <= SCALE, "threshold out of range");
        dynamicThreshold = newThreshold;
    }

    function total() external view returns (uint256) {
        return detections.length;
    }
}

contract EnforcementManager {
    enum Action { Allow, LogOnly, AlertAdmin, Quarantine, IsolateAndNotify }

    DetectionRegistry public registry;
    uint256 public window = 300; // ΔT window (seconds) for repeated-anomaly check

    mapping(bytes32 => uint256) public reputation;     // endpoint reputation, scaled 1e4
    mapping(bytes32 => uint256) public lastHighSeverity;

    event ActionTriggered(bytes32 indexed deviceId, Action action, uint256 anomalyScore);

    constructor(address registryAddress) {
        registry = DetectionRegistry(registryAddress);
    }

    /// Maps (severity S, reputation R, repeated?) -> enforcement action (Section 6).
    function evaluate(bytes32 deviceId, uint256 S) external returns (Action action) {
        uint256 rep = reputation[deviceId]; // 0..1e4
        bool repeated = (block.timestamp - lastHighSeverity[deviceId]) <= window
            && lastHighSeverity[deviceId] != 0;

        if (S > 9500 || repeated) {
            action = Action.IsolateAndNotify;
        } else if (S > 8500 && rep < 7000) {
            action = Action.Quarantine;
        } else if ((S >= 7000 && S <= 8500) || rep <= 5000) {
            action = Action.AlertAdmin;
        } else if (S >= 5000 && S < 7000 && rep > 8000) {
            action = Action.LogOnly;
        } else {
            action = Action.Allow;
        }

        if (S > 8500) {
            lastHighSeverity[deviceId] = block.timestamp;
        }
        emit ActionTriggered(deviceId, action, S);
    }

    function setReputation(bytes32 deviceId, uint256 rep) external {
        require(rep <= 1e4, "reputation out of range");
        reputation[deviceId] = rep;
    }
}

contract AdaptiveLearning {
    uint256 public constant CONSENSUS_BPS = 6600; // 66% validator consensus
    uint256 public modelVersion = 1;
    uint256 public federatedUpdates;

    mapping(uint256 => mapping(address => bool)) public voted;
    mapping(uint256 => uint256) public agreeCount;
    address[] public validators;

    event ConsensusReached(uint256 indexed detectionId, uint256 consensusBps, uint256 modelVersion);

    constructor(address[] memory _validators) {
        validators = _validators;
    }

    /// Validators vote on whether a logged detection is a true anomaly.
    function vote(uint256 detectionId, bool agree) external {
        require(_isValidator(msg.sender), "not a validator");
        require(!voted[detectionId][msg.sender], "already voted");
        voted[detectionId][msg.sender] = true;
        if (agree) agreeCount[detectionId] += 1;

        uint256 consensusBps = (agreeCount[detectionId] * 1e4) / validators.length;
        if (consensusBps >= CONSENSUS_BPS) {
            federatedUpdates += 1;
            if (federatedUpdates % 3 == 0) modelVersion += 1; // trigger federated update
            emit ConsensusReached(detectionId, consensusBps, modelVersion);
        }
    }

    function _isValidator(address a) internal view returns (bool) {
        for (uint256 i = 0; i < validators.length; i++) {
            if (validators[i] == a) return true;
        }
        return false;
    }
}
