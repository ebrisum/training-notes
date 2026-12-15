import React, { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { SvgXml } from "react-native-svg";
import { WebView } from "react-native-webview";
import type { LookCheckResult, SandboxModule } from "../../contracts/designer";
import { designerFonts, useDesignerTheme } from "../../design-system";
import { allowSandboxNavigation, lookCheck, SANDBOX_TIMEOUT_MS, sandboxDocument, sanitizeSvg } from "../../domain/designer";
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
  const waiting = !!html && !output.svg && !output.error;
  // Endless loops or silent code: give up and unmount the WebView, which stops its JavaScript.
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setOutput({ error: `No drawing within ${SANDBOX_TIMEOUT_MS / 1000} s` }), SANDBOX_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waiting, html]);
  return <View style={{ flex: 1, marginTop: 6 }} onLayout={(event) => { const { width, height } = event.nativeEvent.layout; if (width !== box.width || height !== box.height) setBox({ width: Math.round(width), height: Math.round(height) }); }}>
    {waiting ? <WebView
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
      javaScriptCanOpenWindowsAutomatically={false}
      mixedContentMode="never"
      geolocationEnabled={false}
      thirdPartyCookiesEnabled={false}
      sharedCookiesEnabled={false}
      allowsInlineMediaPlayback={false}
      mediaPlaybackRequiresUserAction
      webviewDebuggingEnabled={false}
      saveFormDataDisabled
      textInteractionEnabled={false}
      onShouldStartLoadWithRequest={(request) => allowSandboxNavigation(request.url)}
      onMessage={(event) => {
        try {
          const message = JSON.parse(event.nativeEvent.data) as { svg?: string; ms?: number; error?: string };
          if (message.error || typeof message.svg !== "string") { setOutput({ error: String(message.error ?? "No drawing returned").slice(0, 120) }); return; }
          // Only allowlisted SVG reaches the native renderer: no images, links, scripts or outside URLs.
          const safe = sanitizeSvg(message.svg);
          const checked = lookCheck(safe.svg, box, { palette, surface: theme.surface, ink: theme.ink, fontFamily: designerFonts.regular }, message.ms ?? 0);
          onChecked?.(checked.result);
          setOutput({ svg: checked.svg });
        } catch (failure) { setOutput({ error: failure instanceof Error ? failure.message : "Unreadable drawing" }); }
      }}
    /> : null}
    {output.svg ? <SvgXml xml={output.svg} width={box.width} height={box.height} /> : null}
    {output.error ? <T size={11} color={theme.error}>Drawing failed: {output.error}</T> : null}
    {!output.svg && !output.error ? <View style={{ flex: 1, borderRadius: 6, backgroundColor: theme.disabledBg }} /> : null}
  </View>;
}
