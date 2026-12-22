import { createContext, useContext } from "react";

// Telas ficam abertas em segundo plano ao trocar de menu (KeepAliveOutlet). Uma tela escondida continua rodando,
// mas não deve reagir ao teclado/atalhos: use usePageActive() para saber se ela é a que está na frente.
export const PageActive = createContext(true);
export const usePageActive = () => useContext(PageActive);
