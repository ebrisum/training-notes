import React, { useMemo, useState } from "react";
import { View } from "react-native";
import { SvgXml } from "react-native-svg";
import { WebView } from "react-native-webview";
import type { LookCheckResult, SandboxModule } from "../../contracts/designer";
import { designerFonts, useDesignerTheme } from "../../design-system";
import { lookCheck, sandboxDocument } from "../../domain/designer";
import { T } from "./ui";

/**
 * Experimental tier renderer. The code runs in a hidden WebView whose page sets CSP default-src 'none'
 * (no network, no storage) and only calls render(data, theme, box). The returned SVG is look-checked
 * (palette, contrast, fonts, bounds) and then drawn natively.
 */
export function SandboxView({ module, data, onChecked }: { module: SandboxModule; data: unknown; onChecked?: (result: LookCheckResult) => void }) {
  const theme = useDesignerTheme();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [output, setOutput] = useState<{ svg?: string; error?: string }>({});
  const palette = useMemo(() => [theme.ink, theme.muted, theme.surface, theme.ground, theme.line, theme.divider, theme.accent, theme.reference, ...theme.series, ...theme.ramp, theme.fillSoft, theme.seriesSoft], [theme]);
  const themeTokens = useMemo(() => ({ ink: theme.ink, muted: theme.muted, surface: theme.surface, line: theme.line, series: theme.series, reference: theme.reference, ramp: theme.ramp, font: designerFonts.regular }), [theme]);
  const html = useMemo(() => box.width ? sandboxDocument(module.code, data, themeTokens, box) : null, [module.code, data, themeTokens, box]);
  return <View style={{ flex: 1, marginTop: 6 }} onLayout={(event) => { const { width, height } = event.nativeEvent.layout; if (width !== box.width || height !== box.height) setBox({ width: Math.round(width), height: Math.round(height) }); }}>
    {html && !output.svg && !output.error ? <WebView
      style={{ width: 1, height: 1, opacity: 0 }}
      originWhitelist={["about:blank"]}
      source={{ html, baseUrl: "about:blank" }}
      javaScriptEnabled
      domStorageEnabled={false}
      cacheEnabled={false}
      incognito
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      allowsLinkPreview={false}
      setSupportMultipleWindows={false}
      onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
      onMessage={(event) => {
        try {
          const message = JSON.parse(event.nativeEvent.data) as { svg?: string; ms?: number; error?: string };
          if (message.error || !message.svg) { setOutput({ error: message.error ?? "No drawing returned" }); return; }
          const checked = lookCheck(message.svg, box, { palette, surface: theme.surface, ink: theme.ink, fontFamily: designerFonts.regular }, message.ms ?? 0);
          onChecked?.(checked.result);
          setOutput({ svg: checked.svg });
        } catch { setOutput({ error: "Unreadable drawing" }); }
      }}
    /> : null}
    {output.svg ? <SvgXml xml={output.svg} width={box.width} height={box.height} /> : null}
    {output.error ? <T size={11} color={theme.error}>Drawing failed: {output.error}</T> : null}
    {!output.svg && !output.error ? <View style={{ flex: 1, borderRadius: 6, backgroundColor: theme.disabledBg }} /> : null}
  </View>;
}
