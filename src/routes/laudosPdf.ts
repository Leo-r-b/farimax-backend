import { Router } from 'express';
import { queryOne, rowToLaudo, rowToLote, rowToAnalise } from '../db/index.js';
import puppeteer from 'puppeteer-core';
import { requireSectors } from '../middleware/auth.js';

const router = Router();

const CHROME_PATH = process.env.PUPPETEER_EXECUTABLE_PATH
  || process.env.CHROME_PATH
  || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function generateLaudoHTML(laudo: any, lote: any, analise: any): string {
  const now = new Date();
  const dataColeta = analise?.dataColeta
    ? new Date(analise.dataColeta).toLocaleDateString('pt-BR')
    : lote?.dataEntrada
      ? new Date(lote.dataEntrada).toLocaleDateString('pt-BR')
      : '—';
  const analista = laudo.analista || analise?.analista || '—';
  const nrLaudo = laudo.nrLaudo || `LAU-${now.getFullYear()}-000`;
  const fotoSrc = laudo.foto || analise?.foto || '';
  const observacao = laudo.observacao || analise?.observacao || '';
  const statusLabel = lote?.status === 'laboratorio' ? 'Em Análise' : 'Em Processo';

  const agt = laudo.agt ?? analise?.agt ?? 0;
  const umid = laudo.umidadeImpureza || analise?.umidadeImpureza || '—';
  const cor = laudo.cor || analise?.cor || '—';
  const ph = laudo.phProduto ?? analise?.phProduto ?? '—';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>Laudo ${escapeHtml(nrLaudo)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 210mm; height: 297mm; background: #fff; font-family: Arial, Helvetica, sans-serif; color: #1f2933; }

  .a4-page { width: 194mm; height: 281mm; margin: 0 auto; overflow: hidden; }

  .section-title { font-size: 11px; font-weight: 700; margin: 0 0 3mm 0; color: #1f6b45; text-transform: uppercase; letter-spacing: 0.04em; }

  /* 1. HEADER 28mm */
  .report-header { height: 28mm; display: grid; grid-template-columns: 1fr 1.2fr 1fr; align-items: center; border-bottom: 1px solid #d9e2dd; padding-bottom: 4mm; }
  .rh-left { display: flex; align-items: center; gap: 3mm; }
  .rh-icon { width: 22px; height: 22px; border-radius: 4px; background: #2d5a27; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .rh-icon svg { width: 13px; height: 13px; fill: none; stroke: white; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .rh-brand { display: flex; flex-direction: column; }
  .rh-name { font-size: 18px; font-weight: 700; color: #1a2e1a; line-height: 1.1; }
  .rh-sub { font-size: 9px; color: #6b8a6b; letter-spacing: 0.02em; }
  .rh-center { text-align: center; }
  .rh-title { font-size: 20px; font-weight: 700; color: #2d5a27; letter-spacing: 0.06em; }
  .rh-accent { width: 40px; height: 2px; background: #e67e22; margin: 1px auto 0; border-radius: 1px; }
  .rh-right { text-align: right; }
  .rh-label { display: block; font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.1em; color: #6b8a6b; }
  .rh-nr { display: block; font-size: 12px; font-family: 'Consolas', 'Courier New', monospace; font-weight: 700; color: #1a2e1a; }
  .rh-date { display: block; font-size: 9px; color: #9ab09a; }

  /* 2. IDENTIFICAÇÃO 48mm */
  .identification-section { height: 48mm; padding: 4mm 0; }
  .info-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3mm; }
  .info-card { min-height: 14mm; padding: 3mm; border: 1px solid #e1e7e3; border-radius: 8px; background: #f8fbf9; display: flex; flex-direction: column; justify-content: center; }
  .info-label { display: block; font-size: 8px; font-weight: 600; text-transform: uppercase; color: #6b7280; letter-spacing: 0.05em; margin-bottom: 1mm; }
  .info-value { display: block; font-size: 10px; font-weight: 600; color: #1f2933; }
  .info-mono { font-family: 'Consolas', 'Courier New', monospace; }
  .info-orange { color: #d97706; }
  .info-green { color: #1f6b45; }

  /* 3. ANÁLISE LAB 20mm */
  .lab-section { height: 20mm; }
  .lab-card { height: 100%; padding: 3mm 4mm; border: 1px solid #e1e7e3; border-radius: 8px; background: #fff; display: flex; flex-direction: column; justify-content: center; }
  .lab-row { display: flex; gap: 8mm; font-size: 10px; }
  .lab-label { color: #6b7280; }
  .lab-val { color: #1f2933; font-weight: 600; }

  /* 4. RESULTADOS 42mm */
  .results-section { height: 42mm; padding: 3mm 0; }
  .results-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3mm; }
  .result-card { height: 24mm; padding: 3mm; border-radius: 10px; border: 1px solid #dce7df; background: #f8fbf9; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; }
  .result-label { font-size: 8px; color: #607064; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 1mm; }
  .result-value { font-size: 16px; font-weight: 700; color: #1f2933; }
  .result-hl { color: #1f6b45; }

  /* 5. FOTO + OBSERVAÇÃO 78mm */
  .media-observation-section { height: 78mm; display: grid; grid-template-columns: 1fr 1fr; gap: 5mm; }
  .photo-box, .observation-box { height: 78mm; border: 1px solid #dce7df; border-radius: 12px; padding: 4mm; overflow: hidden; background: #f8fbf9; }
  .photo-img { width: 100%; height: 52mm; object-fit: contain; border-radius: 8px; display: block; }
  .photo-empty { width: 100%; height: 52mm; border: 2px dashed #d4dbd4; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 10px; color: #9ab09a; background: #fafcf9; }
  .observation-text { font-size: 10px; line-height: 1.35; color: #1f2933; max-height: 56mm; overflow: hidden; }
  .obs-empty { color: #9ab09a; font-style: italic; }

  /* 6. ASSINATURAS 38mm */
  .signature-section { height: 38mm; display: grid; grid-template-columns: 1fr 1fr; gap: 12mm; align-items: end; padding-top: 8mm; }
  .sig-col { text-align: center; }
  .sig-line { border-top: 1px solid #333; padding-top: 2mm; }
  .sig-label { font-size: 9px; color: #6b7280; margin-top: 1mm; }

  /* 7. RODAPÉ 18mm */
  .report-footer { height: 18mm; border-top: 1px solid #d9e2dd; padding-top: 3mm; font-size: 8px; color: #6b7280; text-align: center; }
  .footer-row { display: flex; justify-content: space-between; margin-bottom: 2mm; font-size: 9px; color: #1f2933; }
  .footer-note { font-size: 7px; color: #9ab09a; margin-top: 1mm; }
</style>
</head>
<body>
<div class="a4-page">

  <!-- 1. HEADER — 28mm -->
  <div class="report-header">
    <div class="rh-left">
      <div class="rh-icon">
        <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
      </div>
      <div class="rh-brand">
        <span class="rh-name">FARIMAX</span>
        <span class="rh-sub">Controle de Processos Industriais</span>
      </div>
    </div>
    <div class="rh-center">
      <span class="rh-title">LAUDO LABORATORIAL</span>
      <div class="rh-accent"></div>
    </div>
    <div class="rh-right">
      <span class="rh-label">Nº LAUDO</span>
      <span class="rh-nr">${escapeHtml(nrLaudo)}</span>
      <span class="rh-date">${now.toLocaleDateString('pt-BR')} ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
    </div>
  </div>

  <!-- 2. IDENTIFICAÇÃO — 48mm -->
  <div class="identification-section">
    <div class="section-title">Identificação do Lote</div>
    <div class="info-grid">
      <div class="info-card"><span class="info-label">Produto</span><span class="info-value">${escapeHtml(lote?.produto || '—')}</span></div>
      <div class="info-card"><span class="info-label">Fornecedor</span><span class="info-value">${escapeHtml(lote?.fornecedor || '—')}</span></div>
      <div class="info-card"><span class="info-label">Lote</span><span class="info-value info-mono">${escapeHtml(lote?.lotId || '—')}</span></div>
      <div class="info-card"><span class="info-label">Placa</span><span class="info-value info-mono">${escapeHtml(lote?.placa || '—')}</span></div>
      <div class="info-card"><span class="info-label">Peso</span><span class="info-value">${lote?.pesoEntrada?.toLocaleString('pt-BR') || '—'} kg</span></div>
      <div class="info-card"><span class="info-label">Coleta</span><span class="info-value">${escapeHtml(dataColeta)}</span></div>
      <div class="info-card"><span class="info-label">Etapa</span><span class="info-value info-orange">Laboratório</span></div>
      <div class="info-card"><span class="info-label">Status</span><span class="info-value info-green">${escapeHtml(statusLabel)}</span></div>
    </div>
  </div>

  <!-- 3. ANÁLISE LAB — 20mm -->
  <div class="lab-section">
    <div class="lab-card">
      <div class="section-title" style="margin-bottom:1mm">Análise Laboratorial</div>
      <div class="lab-row">
        <div><span class="lab-label">Analista:</span> <span class="lab-val">${escapeHtml(analista)}</span></div>
        <div><span class="lab-label">Data:</span> <span class="lab-val">${now.toLocaleDateString('pt-BR')} ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div>
      </div>
    </div>
  </div>

  <!-- 4. RESULTADOS — 42mm -->
  <div class="results-section">
    <div class="section-title">Resultados da Análise</div>
    <div class="results-grid">
      <div class="result-card"><span class="result-label">AGT</span><span class="result-value result-hl">${agt}%</span></div>
      <div class="result-card"><span class="result-label">Umidade / Impureza</span><span class="result-value">${escapeHtml(umid)}</span></div>
      <div class="result-card"><span class="result-label">Cor (Gardner)</span><span class="result-value">${escapeHtml(cor)}</span></div>
      <div class="result-card"><span class="result-label">pH do Produto</span><span class="result-value">${ph}</span></div>
    </div>
  </div>

  <!-- 5. FOTO + OBSERVAÇÃO — 78mm -->
  <div class="media-observation-section">
    <div class="photo-box">
      <div class="section-title">Foto do Produto</div>
      ${fotoSrc ? `<img src="${fotoSrc}" class="photo-img" alt="Produto" />` : `<div class="photo-empty">Sem foto anexada</div>`}
    </div>
    <div class="observation-box">
      <div class="section-title">Observação</div>
      <div class="observation-text">${observacao ? escapeHtml(observacao) : '<span class="obs-empty">Sem observações.</span>'}</div>
    </div>
  </div>

  <!-- 6. ASSINATURAS — 38mm -->
  <div class="signature-section">
    <div class="sig-col"><div class="sig-line"></div><div class="sig-label">Assinatura do Responsável</div></div>
    <div class="sig-col"><div class="sig-line"></div><div class="sig-label">Visto do Supervisor</div></div>
  </div>

  <!-- 7. RODAPÉ — 18mm -->
  <div class="report-footer">
    <div class="footer-row">
      <span>Data: ${now.toLocaleDateString('pt-BR')} — ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
      <span>Responsável: ${escapeHtml(analista)}</span>
    </div>
    <div class="footer-note">Documento gerado eletronicamente pelo sistema Farimax Controle de Processos — Laudo #${escapeHtml(nrLaudo)}</div>
  </div>

</div>
</body>
</html>`;
}

// GET /api/laudos/:nodeId/pdf
router.get('/:nodeId/pdf', requireSectors('laboratorio', 'comercial', 'estoque'), async (req, res) => {
  try {
    const laudoRow = queryOne('SELECT * FROM laudos WHERE node_id = ?', [req.params.nodeId]);
    if (!laudoRow) {
      return res.status(404).json({ error: 'Laudo not found' });
    }
    const laudo = rowToLaudo(laudoRow);

    const loteRow = queryOne('SELECT * FROM lotes WHERE lot_id = ?', [laudo.lotId]);
    const lote = loteRow ? rowToLote(loteRow) : {};

    const analiseRow = queryOne('SELECT * FROM analises WHERE lot_id = ?', [laudo.lotId]);
    const analise = analiseRow ? rowToAnalise(analiseRow) : {};

    const html = generateLaudoHTML(laudo, lote, analise);

    let browser;
    try {
      browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
      });

      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load', timeout: 15000 });

      await page.evaluate(() => {
        const imgs = document.querySelectorAll('img');
        return Promise.all(
          Array.from(imgs).map(img => {
            if (img.complete && img.naturalHeight > 0) return Promise.resolve();
            return new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
              setTimeout(resolve, 5000);
            });
          })
        );
      });

      const pdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '8mm', right: '8mm', bottom: '8mm', left: '8mm' },
        preferCSSPageSize: false,
      });

      const nrLaudo = laudo.nrLaudo || laudo.nodeId;
      const filename = `Laudo-${nrLaudo}-${laudo.lotId || 'unknown'}.pdf`;

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.end(Buffer.from(pdfBuffer));
    } finally {
      if (browser) await browser.close();
    }
  } catch (error: any) {
    console.error('PDF generation error:', error);
    res.status(500).json({ error: 'Failed to generate PDF', details: error?.message });
  }
});

export default router;
