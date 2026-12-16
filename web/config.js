window.APP_CONFIG = {
  relayerUrl: "",
  networks: {
    8217: {
      name: "Kaia Mainnet",
      chainId: "0x2019",
      chainIdDecimal: 8217,
      rpcUrl: "https://public-en.node.kaia.io",
      explorerUrl: "https://kaiascan.io",
      nativeCurrency: { name: "KAIA", symbol: "KAIA", decimals: 18 }
    },
    1001: {
      name: "Kairos Testnet",
      chainId: "0x3e9",
      chainIdDecimal: 1001,
      rpcUrl: "https://public-en-kairos.node.kaia.io",
      explorerUrl: "https://kairos.kaiascan.io",
      nativeCurrency: { name: "KAIA", symbol: "KAIA", decimals: 18 }
    }
  }
};
