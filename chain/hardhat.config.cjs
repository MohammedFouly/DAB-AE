/** Hardhat config for the DAB-AE local chain.
 *  Runs a standard local node on http://127.0.0.1:8545 (chainId 31337). */
require("hardhat");

module.exports = {
  solidity: {
    version: "0.8.20",
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    // `npx hardhat node` serves this automatically; listeners connect via ws/http
    hardhat: { chainId: 31337 },
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
  },
};
