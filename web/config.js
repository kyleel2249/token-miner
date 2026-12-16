window.APP_CONFIG = {
  relayerUrl: "",
  // Absolute URL of the deployed site. Empty on the web (same origin); set at build time for Android.
  apiBaseUrl: "",
  // Network offered when a wallet is not on Kaia, and used for read-only statistics.
  defaultChainId: 8217,
  networks: {
    8217: { name: "Kaia Mainnet", chainId: "0x2019", chainIdDecimal: 8217, rpcUrl: "https://public-en.node.kaia.io", explorerUrl: "https://kaiascan.io", nativeCurrency: { name: "KAIA", symbol: "KAIA", decimals: 18 } },
    1001: { name: "Kairos Testnet", chainId: "0x3e9", chainIdDecimal: 1001, rpcUrl: "https://public-en-kairos.node.kaia.io", explorerUrl: "https://kairos.kaiascan.io", nativeCurrency: { name: "KAIA", symbol: "KAIA", decimals: 18 } }
  },
  musd: {
    name: "MetaMask USD",
    symbol: "MUSD",
    address: "0xacA92E438df0B2401fF60dA7E4337B687a2435DA",
    decimals: 6,
    chainId: 59144,
    chainName: "Linea Mainnet",
    rpcUrl: "https://rpc.linea.build",
    explorerUrl: "https://lineascan.build"
  },
  sigmaTokenStartBlock: 0
};
