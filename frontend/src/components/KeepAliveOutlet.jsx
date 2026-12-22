import React, { useRef } from "react";
import { useLocation, useOutlet } from "react-router-dom";
import PageErrorBoundary from "@/components/PageErrorBoundary";
import { PageActive } from "@/lib/pageActive";

const MAX_PAGES = 12;
// mesma tela com parâmetros diferentes (/terminal/xyz) fica numa entrada só
const pageKey = (path) => (path.startsWith("/terminal") ? "/terminal" : path.replace(/\/+$/, "") || "/");

/** Igual ao <Outlet/>, mas a tela de onde você saiu continua montada (escondida): execução em lote, script de OLT,
 *  buscas e formulários seguem do jeito que estavam quando você volta. Guarda as últimas MAX_PAGES telas. */
export default function KeepAliveOutlet() {
  const { pathname } = useLocation();
  const outlet = useOutlet();
  const key = pageKey(pathname);
  const cache = useRef(new Map());          // chave -> { el, at }
  if (outlet) {
    cache.current.set(key, { el: outlet, at: Date.now() });
    if (cache.current.size > MAX_PAGES) {
      const old = [...cache.current.entries()].filter(([k]) => k !== key).sort((a, b) => a[1].at - b[1].at)[0];
      if (old) cache.current.delete(old[0]);
    }
  }
  return (
    <>
      {[...cache.current.entries()].map(([k, v]) => {
        const on = k === key;
        return (
          <PageActive.Provider key={k} value={on}>
            {/* escondida com visibility (não display:none): mantém a rolagem e o tamanho dos mapas/gráficos */}
            <div className={on ? "flex-1 min-h-0 flex flex-col" : "absolute inset-0 flex flex-col overflow-hidden"} aria-hidden={!on}
              style={on ? undefined : { visibility: "hidden", pointerEvents: "none", zIndex: -1 }} data-page={k}>
              <PageErrorBoundary resetKey={k}>{v.el}</PageErrorBoundary>
            </div>
          </PageActive.Provider>
        );
      })}
    </>
  );
}
