import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { getContractReadOnly, getContractWithSigner } from "./components/useContract";
import "./App.css";
import { useAccount } from 'wagmi';
import { useFhevm, useEncrypt, useDecrypt } from '../fhevm-sdk/src';
import { ethers } from 'ethers';

interface GridData {
  id: string;
  name: string;
  timestamp: number;
  creator: string;
  publicValue1: number;
  publicValue2: number;
  description: string;
  isVerified: boolean;
  decryptedValue: number;
  encryptedValueHandle?: string;
}

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const [loading, setLoading] = useState(true);
  const [gridData, setGridData] = useState<GridData[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingData, setCreatingData] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ 
    visible: false, 
    status: "pending" as const, 
    message: "" 
  });
  const [newData, setNewData] = useState({ 
    name: "", 
    consumption: "", 
    peakHours: "", 
    description: "" 
  });
  const [selectedData, setSelectedData] = useState<GridData | null>(null);
  const [decryptedValue, setDecryptedValue] = useState<number | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [contractAddress, setContractAddress] = useState("");
  const [fhevmInitializing, setFhevmInitializing] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [statistics, setStatistics] = useState({
    totalData: 0,
    verifiedData: 0,
    totalConsumption: 0,
    averagePeak: 0
  });
  const [filterVerified, setFilterVerified] = useState(false);

  const { status, initialize, isInitialized } = useFhevm();
  const { encrypt, isEncrypting} = useEncrypt();
  const { verifyDecryption, isDecrypting: fheIsDecrypting } = useDecrypt();

  useEffect(() => {
    const initFhevmAfterConnection = async () => {
      if (!isConnected) return;
      if (isInitialized || fhevmInitializing) return;
      
      try {
        setFhevmInitializing(true);
        await initialize();
      } catch (error) {
        setTransactionStatus({ 
          visible: true, 
          status: "error", 
          message: "FHEVM initialization failed" 
        });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      } finally {
        setFhevmInitializing(false);
      }
    };

    initFhevmAfterConnection();
  }, [isConnected, isInitialized, initialize, fhevmInitializing]);

  useEffect(() => {
    const loadDataAndContract = async () => {
      if (!isConnected) {
        setLoading(false);
        return;
      }
      
      try {
        await loadData();
        const contract = await getContractReadOnly();
        if (contract) setContractAddress(await contract.getAddress());
      } catch (error) {
        console.error('Failed to load data:', error);
      } finally {
        setLoading(false);
      }
    };

    loadDataAndContract();
  }, [isConnected]);

  useEffect(() => {
    calculateStatistics();
  }, [gridData]);

  const calculateStatistics = () => {
    const total = gridData.length;
    const verified = gridData.filter(d => d.isVerified).length;
    const totalConsumption = gridData.reduce((sum, d) => sum + d.publicValue1, 0);
    const avgPeak = total > 0 ? gridData.reduce((sum, d) => sum + d.publicValue2, 0) / total : 0;
    
    setStatistics({
      totalData: total,
      verifiedData: verified,
      totalConsumption,
      averagePeak: Number(avgPeak.toFixed(2))
    });
  };

  const loadData = async () => {
    if (!isConnected) return;
    
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      await contract.isAvailable();
      
      const businessIds = await contract.getAllBusinessIds();
      const dataList: GridData[] = [];
      
      for (const businessId of businessIds) {
        try {
          const businessData = await contract.getBusinessData(businessId);
          dataList.push({
            id: businessId,
            name: businessData.name,
            timestamp: Number(businessData.timestamp),
            creator: businessData.creator,
            publicValue1: Number(businessData.publicValue1) || 0,
            publicValue2: Number(businessData.publicValue2) || 0,
            description: businessData.description,
            isVerified: businessData.isVerified,
            decryptedValue: Number(businessData.decryptedValue) || 0
          });
        } catch (e) {
          console.error('Error loading business data:', e);
        }
      }
      
      setGridData(dataList);
    } catch (e) {
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
    }
  };

  const createData = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setCreatingData(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Encrypting data with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract");
      
      const consumptionValue = parseInt(newData.consumption) || 0;
      const businessId = `grid-${Date.now()}`;
      
      const encryptedResult = await encrypt(contractAddress, address, consumptionValue);
      
      const tx = await contract.createBusinessData(
        businessId,
        newData.name,
        encryptedResult.encryptedData,
        encryptedResult.proof,
        parseInt(newData.peakHours) || 0,
        0,
        newData.description || "Smart grid electricity data"
      );
      
      setTransactionStatus({ visible: true, status: "pending", message: "Waiting for transaction confirmation..." });
      await tx.wait();
      
      setTransactionStatus({ visible: true, status: "success", message: "Data created successfully!" });
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
      
      await loadData();
      setShowCreateModal(false);
      setNewData({ name: "", consumption: "", peakHours: "", description: "" });
    } catch (e: any) {
      const errorMessage = e.message?.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setCreatingData(false); 
    }
  };

  const decryptData = async (businessId: string): Promise<number | null> => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const contractRead = await getContractReadOnly();
      if (!contractRead) return null;
      
      const businessData = await contractRead.getBusinessData(businessId);
      if (businessData.isVerified) {
        const storedValue = Number(businessData.decryptedValue) || 0;
        setDecryptedValue(storedValue);
        setTransactionStatus({ 
          visible: true, 
          status: "success", 
          message: "Data already verified on-chain" 
        });
        setTimeout(() => {
          setTransactionStatus({ visible: false, status: "pending", message: "" });
        }, 2000);
        return storedValue;
      }
      
      const contractWrite = await getContractWithSigner();
      if (!contractWrite) return null;
      
      const encryptedValueHandle = await contractRead.getEncryptedValue(businessId);
      
      const result = await verifyDecryption(
        [encryptedValueHandle],
        contractAddress,
        (abiEncodedClearValues: string, decryptionProof: string) => 
          contractWrite.verifyDecryption(businessId, abiEncodedClearValues, decryptionProof)
      );
      
      setTransactionStatus({ visible: true, status: "pending", message: "Verifying decryption on-chain..." });
      
      const clearValue = result.decryptionResult.clearValues[encryptedValueHandle];
      
      await loadData();
      
      setTransactionStatus({ visible: true, status: "success", message: "Data decrypted and verified successfully!" });
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
      
      setDecryptedValue(Number(clearValue));
      return Number(clearValue);
      
    } catch (e: any) { 
      if (e.message?.includes("Data already verified")) {
        setTransactionStatus({ 
          visible: true, 
          status: "success", 
          message: "Data is already verified on-chain" 
        });
        setTimeout(() => {
          setTransactionStatus({ visible: false, status: "pending", message: "" });
        }, 2000);
        await loadData();
        return null;
      }
      
      setTransactionStatus({ 
        visible: true, 
        status: "error", 
        message: "Decryption failed: " + (e.message || "Unknown error") 
      });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const handleDecrypt = async (data: GridData) => {
    const decrypted = await decryptData(data.id);
    if (decrypted !== null) {
      setDecryptedValue(decrypted);
    }
  };

  const filteredData = gridData.filter(item => {
    const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                         item.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesFilter = !filterVerified || item.isVerified;
    return matchesSearch && matchesFilter;
  });

  if (!isConnected) {
    return (
      <div className="app-container">
        <header className="app-header">
          <div className="logo">
            <h1>SmartGridEncrypt ⚡</h1>
            <p>Smart Grid Load Prediction · Fully Homomorphic Encryption</p>
          </div>
          <div className="header-actions">
            <div className="wallet-connect-wrapper">
              <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
            </div>
          </div>
        </header>
        
        <div className="connection-prompt">
          <div className="connection-content">
            <div className="connection-icon">⚡</div>
            <h2>Connect Wallet to Start Encrypted Prediction</h2>
            <p>Connect your wallet to initialize the FHE encryption system and protect your electricity usage privacy</p>
            <div className="connection-steps">
              <div className="step">
                <span>1</span>
                <p>Click the button above to connect wallet</p>
              </div>
              <div className="step">
                <span>2</span>
                <p>FHE system will automatically initialize</p>
              </div>
              <div className="step">
                <span>3</span>
                <p>Start encrypting electricity data and predictions</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!isInitialized || fhevmInitializing) {
    return (
      <div className="loading-screen">
        <div className="fhe-spinner"></div>
        <p>Initializing FHE Encryption System...</p>
        <p>Status: {fhevmInitializing ? "Initializing FHEVM" : status}</p>
        <p className="loading-note">This may take a few moments</p>
      </div>
    );
  }

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Loading encrypted grid system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <h1>SmartGridEncrypt ⚡</h1>
          <p>Fully Homomorphic Encrypted Smart Grid Load Prediction</p>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-btn"
          >
            + Add Electricity Data
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="left-panel">
          <div className="panel stats-panel">
            <h3>📊 Data Statistics</h3>
            <div className="stats-grid">
              <div className="stat-item">
                <div className="stat-value">{statistics.totalData}</div>
                <div className="stat-label">Total Data</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{statistics.verifiedData}</div>
                <div className="stat-label">Verified Data</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{statistics.totalConsumption}</div>
                <div className="stat-label">Total Consumption</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{statistics.averagePeak}</div>
                <div className="stat-label">Avg Peak Hours</div>
              </div>
            </div>
          </div>
          
          <div className="panel chart-panel">
            <h3>📈 Load Prediction Trend</h3>
            <div className="chart-container">
              <div className="chart-placeholder">
                {gridData.length === 0 ? (
                  <p className="no-data">No data available</p>
                ) : (
                  <div className="chart-bars">
                    {gridData.slice(0, 6).map((item, index) => (
                      <div key={index} className="chart-bar-container">
                        <div 
                          className="chart-bar" 
                          style={{ height: `${Math.min(100, (item.publicValue1 / 10) * 100)}%` }}
                        >
                          <span className="bar-value">{item.publicValue1}</span>
                        </div>
                        <div className="bar-label">D{index + 1}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
          
          <div className="panel realtime-panel">
            <h3>⚡ Real-time Dashboard</h3>
            <div className="realtime-grid">
              <div className="realtime-item">
                <div className="realtime-value">{gridData.length * 150}</div>
                <div className="realtime-label">Current Load (MW)</div>
              </div>
              <div className="realtime-item">
                <div className="realtime-value">{(gridData.length * 0.85).toFixed(1)}%</div>
                <div className="realtime-label">Prediction Accuracy</div>
              </div>
              <div className="realtime-item">
                <div className="realtime-value">{gridData.filter(d => d.isVerified).length}</div>
                <div className="realtime-label">Encrypted Verified</div>
              </div>
              <div className="realtime-item">
                <div className="realtime-value">{gridData.length * 24}</div>
                <div className="realtime-label">Cost Savings ($)</div>
              </div>
            </div>
          </div>
        </div>
        
        <div className="right-panel">
          <div className="panel data-panel">
            <div className="panel-header">
              <h3>🔐 Encrypted Electricity Data List</h3>
              <div className="panel-controls">
                <div className="search-box">
                  <input
                    type="text"
                    placeholder="Search data..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="search-input"
                  />
                </div>
                <label className="filter-toggle">
                  <input
                    type="checkbox"
                    checked={filterVerified}
                    onChange={(e) => setFilterVerified(e.target.checked)}
                  />
                  Show Verified Only
                </label>
                <button 
                  onClick={loadData} 
                  className="refresh-btn" 
                  disabled={isRefreshing}
                >
                  {isRefreshing ? "Refreshing..." : "🔄"}
                </button>
              </div>
            </div>
            
            <div className="data-list">
              {filteredData.length === 0 ? (
                <div className="no-data">
                  <p>No data found</p>
                  <button 
                    className="create-btn" 
                    onClick={() => setShowCreateModal(true)}
                  >
                    Create First Data
                  </button>
                </div>
              ) : filteredData.map((data, index) => (
                <div 
                  className={`data-item ${selectedData?.id === data.id ? "selected" : ""} ${data.isVerified ? "verified" : ""}`} 
                  key={index}
                  onClick={() => setSelectedData(data)}
                >
                  <div className="data-header">
                    <div className="data-name">{data.name}</div>
                    <div className="data-status">
                      {data.isVerified ? "✅ Verified" : "🔒 Encrypted"}
                    </div>
                  </div>
                  <div className="data-meta">
                    <span>Peak: {data.publicValue2} hours</span>
                    <span>Created: {new Date(data.timestamp * 1000).toLocaleDateString()}</span>
                  </div>
                  <div className="data-description">{data.description}</div>
                  <div className="data-creator">Creator: {data.creator.substring(0, 6)}...{data.creator.substring(38)}</div>
                  {data.isVerified && data.decryptedValue > 0 && (
                    <div className="data-decrypted">Decrypted: {data.decryptedValue} kWh</div>
                  )}
                </div>
              ))}
            </div>
          </div>
          
          {selectedData && (
            <div className="panel detail-panel">
              <div className="detail-header">
                <h3>🔍 Data Details</h3>
                <button onClick={() => setSelectedData(null)} className="close-btn">×</button>
              </div>
              <div className="detail-content">
                <div className="detail-row">
                  <span>Data Name:</span>
                  <strong>{selectedData.name}</strong>
                </div>
                <div className="detail-row">
                  <span>Created Time:</span>
                  <strong>{new Date(selectedData.timestamp * 1000).toLocaleString()}</strong>
                </div>
                <div className="detail-row">
                  <span>Peak Hours:</span>
                  <strong>{selectedData.publicValue2} hours</strong>
                </div>
                <div className="detail-row">
                  <span>Encryption Status:</span>
                  <strong className={selectedData.isVerified ? "verified" : "encrypted"}>
                    {selectedData.isVerified ? "✅ On-chain Verified" : "🔐 FHE Encrypted"}
                  </strong>
                </div>
                <div className="detail-row">
                  <span>Consumption:</span>
                  <strong>
                    {selectedData.isVerified ? 
                      `${selectedData.decryptedValue} kWh (Decrypted)` : 
                      "🔒 Encrypted (Click to verify)"
                    }
                  </strong>
                </div>
                <div className="detail-actions">
                  <button 
                    onClick={() => handleDecrypt(selectedData)}
                    disabled={isDecrypting || fheIsDecrypting}
                    className={`decrypt-btn ${selectedData.isVerified ? 'verified' : ''}`}
                  >
                    {isDecrypting || fheIsDecrypting ? "Verifying..." : 
                     selectedData.isVerified ? "✅ Verified" : "🔓 Verify Decryption"}
                  </button>
                </div>
                <div className="fhe-process">
                  <h4>FHE Encryption Process</h4>
                  <div className="process-steps">
                    <div className="step">
                      <div className="step-number">1</div>
                      <div className="step-text">Encrypt electricity data on client</div>
                    </div>
                    <div className="step-arrow">→</div>
                    <div className="step">
                      <div className="step-number">2</div>
                      <div className="step-text">Store ciphertext on blockchain</div>
                    </div>
                    <div className="step-arrow">→</div>
                    <div className="step">
                      <div className="step-number">3</div>
                      <div className="step-text">Perform predictions while encrypted</div>
                    </div>
                    <div className="step-arrow">→</div>
                    <div className="step">
                      <div className="step-number">4</div>
                      <div className="step-text">Local decryption after authorization</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      
      {showCreateModal && (
        <ModalCreateData 
          onSubmit={createData} 
          onClose={() => setShowCreateModal(false)} 
          creating={creatingData} 
          data={newData} 
          setData={setNewData}
          isEncrypting={isEncrypting}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
    </div>
  );
};

const ModalCreateData: React.FC<{
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  data: any;
  setData: (data: any) => void;
  isEncrypting: boolean;
}> = ({ onSubmit, onClose, creating, data, setData, isEncrypting }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    if (name === 'consumption' || name === 'peakHours') {
      const intValue = value.replace(/[^\d]/g, '');
      setData({ ...data, [name]: intValue });
    } else {
      setData({ ...data, [name]: value });
    }
  };

  return (
    <div className="modal-overlay">
      <div className="create-data-modal">
        <div className="modal-header">
          <h2>Add Encrypted Electricity Data</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <strong>⚡ Fully Homomorphic Encryption</strong>
            <p>Electricity consumption will be encrypted with Zama FHE to protect your private data</p>
          </div>
          
          <div className="form-group">
            <label>Data Name *</label>
            <input 
              type="text" 
              name="name" 
              value={data.name} 
              onChange={handleChange} 
              placeholder="Enter data name..." 
            />
          </div>
          
          <div className="form-group">
            <label>Consumption (kWh, integer) *</label>
            <input 
              type="number" 
              name="consumption" 
              value={data.consumption} 
              onChange={handleChange} 
              placeholder="Enter consumption..." 
              step="1"
              min="0"
            />
            <div className="data-type-label">FHE Encrypted Integer</div>
          </div>
          
          <div className="form-group">
            <label>Peak Hours (1-24) *</label>
            <input 
              type="number" 
              min="1" 
              max="24" 
              name="peakHours" 
              value={data.peakHours} 
              onChange={handleChange} 
              placeholder="Enter peak hours..." 
            />
            <div className="data-type-label">Public Data</div>
          </div>
          
          <div className="form-group">
            <label>Description</label>
            <textarea 
              name="description" 
              value={data.description} 
              onChange={handleChange} 
              placeholder="Enter data description..."
              rows={3}
            />
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={creating || isEncrypting || !data.name || !data.consumption || !data.peakHours} 
            className="submit-btn"
          >
            {creating || isEncrypting ? "Encrypting and Creating..." : "Create Data"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;