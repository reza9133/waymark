import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import { AppProvider } from "./lib/app.jsx";
import { WalletProvider } from "./wallet/WalletProvider.jsx";
import { TxProvider } from "./components/TxDialog.jsx";
import "./styles/base.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <AppProvider>
        <WalletProvider>
          <TxProvider>
            <App />
          </TxProvider>
        </WalletProvider>
      </AppProvider>
    </BrowserRouter>
  </React.StrictMode>
);
