// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { FHE, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract SmartGridFHEVault is ZamaEthereumConfig {

    struct GridData {
        string location;                  
        euint32 encryptedConsumption;     
        uint256 publicLoadEstimate;       
        uint256 peakHour;                 
        string notes;                     
        address submitter;                
        uint256 submissionTime;            
        uint32 decryptedConsumption;      
        bool verificationStatus;          
    }

    mapping(string => GridData) private gridRecords;
    string[] private gridRecordIds;

    event GridDataSubmitted(string indexed recordId, address indexed submitter);
    event ConsumptionDecrypted(string indexed recordId, uint32 decryptedValue);

    constructor() ZamaEthereumConfig() {
    }

    function submitGridData(
        string calldata recordId,
        string calldata location,
        externalEuint32 encryptedConsumption,
        bytes calldata proofOfInput,
        uint256 publicLoadEstimate,
        uint256 peakHour,
        string calldata notes
    ) external {
        require(bytes(gridRecords[recordId].location).length == 0, "Record exists");

        require(FHE.isInitialized(FHE.fromExternal(encryptedConsumption, proofOfInput)), "Invalid input");

        gridRecords[recordId] = GridData({
            location: location,
            encryptedConsumption: FHE.fromExternal(encryptedConsumption, proofOfInput),
            publicLoadEstimate: publicLoadEstimate,
            peakHour: peakHour,
            notes: notes,
            submitter: msg.sender,
            submissionTime: block.timestamp,
            decryptedConsumption: 0,
            verificationStatus: false
        });

        FHE.allowThis(gridRecords[recordId].encryptedConsumption);
        FHE.makePubliclyDecryptable(gridRecords[recordId].encryptedConsumption);

        gridRecordIds.push(recordId);
        emit GridDataSubmitted(recordId, msg.sender);
    }

    function confirmDecryption(
        string calldata recordId,
        bytes memory encodedClearValue,
        bytes memory decryptionProof
    ) external {
        require(bytes(gridRecords[recordId].location).length > 0, "Record missing");
        require(!gridRecords[recordId].verificationStatus, "Already verified");

        bytes32 ;
        ciphertexts[0] = FHE.toBytes32(gridRecords[recordId].encryptedConsumption);

        FHE.checkSignatures(ciphertexts, encodedClearValue, decryptionProof);

        uint32 clearConsumption = abi.decode(encodedClearValue, (uint32));
        gridRecords[recordId].decryptedConsumption = clearConsumption;
        gridRecords[recordId].verificationStatus = true;

        emit ConsumptionDecrypted(recordId, clearConsumption);
    }

    function fetchEncryptedConsumption(string calldata recordId) external view returns (euint32) {
        require(bytes(gridRecords[recordId].location).length > 0, "Record missing");
        return gridRecords[recordId].encryptedConsumption;
    }

    function fetchGridData(string calldata recordId) external view returns (
        string memory location,
        uint256 publicLoadEstimate,
        uint256 peakHour,
        string memory notes,
        address submitter,
        uint256 submissionTime,
        bool verificationStatus,
        uint32 decryptedConsumption
    ) {
        require(bytes(gridRecords[recordId].location).length > 0, "Record missing");
        GridData storage data = gridRecords[recordId];

        return (
            data.location,
            data.publicLoadEstimate,
            data.peakHour,
            data.notes,
            data.submitter,
            data.submissionTime,
            data.verificationStatus,
            data.decryptedConsumption
        );
    }

    function listAllGridRecordIds() external view returns (string[] memory) {
        return gridRecordIds;
    }

    function isOperational() public pure returns (bool) {
        return true;
    }
}
