import { execFile } from 'child_process';
import express from 'express';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import type http from 'http';
import type { DetectedPrinter, PhotoTemplate } from './src/types/booth.ts';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/i;

export interface StartServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  publicPresetsDir?: string;
  userDataDir?: string;
  isProd?: boolean;
  isDesktop?: boolean;
}

interface ServerPaths {
  isProd: boolean;
  isDesktop: boolean;
  publicPresetsDir: string;
  publicAssetsDir: string;
  publicManifestPath: string;
  distDir: string;
  distPresetsDir: string;
  distAssetsDir: string;
  distManifestPath: string;
  userPresetsDir: string | null;
  userAssetsDir: string | null;
  userManifestPath: string | null;
}

function resolveServerPaths(options: StartServerOptions): ServerPaths {
  const isProd = options.isProd ?? process.env.NODE_ENV === 'production';
  const isDesktop = options.isDesktop ?? process.env.SNAPPY_DESKTOP === '1';
  const distDir = path.resolve(
    options.distDir || process.env.SNAPPY_DIST_DIR || path.join(__dirname, 'dist')
  );
  const publicPresetsDir = path.resolve(
    options.publicPresetsDir || path.join(__dirname, 'public', 'presets')
  );
  const userDataDirRaw = options.userDataDir || process.env.SNAPPY_USER_DATA_DIR || '';
  const userPresetsDir = userDataDirRaw
    ? path.join(path.resolve(userDataDirRaw), 'presets')
    : null;

  return {
    isProd,
    isDesktop,
    publicPresetsDir,
    publicAssetsDir: path.join(publicPresetsDir, 'assets'),
    publicManifestPath: path.join(publicPresetsDir, 'manifest.json'),
    distDir,
    distPresetsDir: path.join(distDir, 'presets'),
    distAssetsDir: path.join(distDir, 'presets', 'assets'),
    distManifestPath: path.join(distDir, 'presets', 'manifest.json'),
    userPresetsDir,
    userAssetsDir: userPresetsDir ? path.join(userPresetsDir, 'assets') : null,
    userManifestPath: userPresetsDir ? path.join(userPresetsDir, 'manifest.json') : null,
  };
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 80);
  return cleaned || `preset-${Date.now()}`;
}

function extFromMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('svg')) return 'svg';
  return 'jpg';
}

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function readManifestFile(filePath: string): Promise<PhotoTemplate[]> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as { templates?: unknown };
    if (parsed && Array.isArray(parsed.templates)) {
      return parsed.templates as PhotoTemplate[];
    }
  } catch {
    // Missing or unreadable manifest
  }
  return [];
}

async function readManifest(paths: ServerPaths): Promise<PhotoTemplate[]> {
  const baseCandidates = paths.isProd
    ? [paths.distManifestPath, paths.publicManifestPath]
    : [paths.publicManifestPath];

  let bundled: PhotoTemplate[] = [];
  for (const candidate of baseCandidates) {
    const rows = await readManifestFile(candidate);
    if (rows.length > 0) {
      bundled = rows;
      break;
    }
  }

  if (!paths.userManifestPath) {
    return bundled;
  }

  const userRows = await readManifestFile(paths.userManifestPath);
  if (userRows.length === 0) {
    return bundled;
  }

  const seen = new Set<string>();
  const merged: PhotoTemplate[] = [];
  for (const t of [...userRows, ...bundled]) {
    if (!seen.has(t.id)) {
      seen.add(t.id);
      merged.push(t);
    }
  }
  return merged;
}

async function writeManifest(paths: ServerPaths, templates: PhotoTemplate[]): Promise<void> {
  const payload = JSON.stringify({ templates }, null, 2) + '\n';
  if (paths.userPresetsDir && paths.userManifestPath) {
    await ensureDir(paths.userPresetsDir);
    await fs.writeFile(paths.userManifestPath, payload, 'utf8');
    return;
  }

  await ensureDir(paths.publicPresetsDir);
  await fs.writeFile(paths.publicManifestPath, payload, 'utf8');

  if (await pathExists(paths.distDir)) {
    await ensureDir(paths.distPresetsDir);
    await fs.writeFile(paths.distManifestPath, payload, 'utf8');
  }
}

async function writeAssetFile(
  paths: ServerPaths,
  filename: string,
  buffer: Buffer
): Promise<string> {
  if (paths.userAssetsDir) {
    await ensureDir(paths.userAssetsDir);
    await fs.writeFile(path.join(paths.userAssetsDir, filename), buffer);
    return `/presets/assets/${filename}`;
  }

  await ensureDir(paths.publicAssetsDir);
  await fs.writeFile(path.join(paths.publicAssetsDir, filename), buffer);

  if (await pathExists(paths.distDir)) {
    await ensureDir(paths.distAssetsDir);
    await fs.writeFile(path.join(paths.distAssetsDir, filename), buffer);
  }

  return `/presets/assets/${filename}`;
}

async function maybeExternalizeImage(
  paths: ServerPaths,
  value: string | undefined,
  safeTemplateId: string,
  suffix: string
): Promise<string | undefined> {
  if (!value || typeof value !== 'string') return value;
  const match = DATA_URL_RE.exec(value);
  if (!match) return value;

  const mime = match[1];
  const base64 = match[2];
  const ext = extFromMime(mime);
  const filename = `${safeTemplateId}-${suffix}-${Date.now()}.${ext}`;
  const buffer = Buffer.from(base64, 'base64');
  return writeAssetFile(paths, filename, buffer);
}

async function removeTemplateAssets(paths: ServerPaths, safeTemplateId: string): Promise<void> {
  const prefix = `${safeTemplateId}-`;
  const dirs = paths.userAssetsDir
    ? [paths.userAssetsDir]
    : [paths.publicAssetsDir, paths.distAssetsDir];
  for (const dir of dirs) {
    try {
      const entries = await fs.readdir(dir);
      await Promise.all(
        entries
          .filter((name) => name.startsWith(prefix))
          .map((name) => fs.unlink(path.join(dir, name)).catch(() => undefined))
      );
    } catch {
      // Directory may not exist yet
    }
  }
}

async function detectSystemPrinters(): Promise<{
  available: boolean;
  defaultPrinter: string | null;
  printers: DetectedPrinter[];
}> {
  if (process.platform === 'win32') {
    try {
      const psDetect = [
        'Add-Type -AssemblyName System.Drawing',
        '$def = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName',
        '$list = @()',
        'foreach ($n in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {',
        '  $list += @{ name = $n; isDefault = ($n -eq $def); status = "Ready" }',
        '}',
        '@{ defaultPrinter = $def; printers = $list } | ConvertTo-Json -Compress -Depth 3',
      ].join('; ');
      const encoded = Buffer.from(psDetect, 'utf16le').toString('base64');
      const { stdout } = await execFileAsync(
        'powershell',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { timeout: 4000 }
      );
      const trimmed = (stdout || '').trim();
      if (trimmed) {
        const parsed = JSON.parse(trimmed) as {
          defaultPrinter?: string;
          printers?:
            | { name?: string; isDefault?: boolean; status?: string }
            | Array<{ name?: string; isDefault?: boolean; status?: string }>;
        };
        const rawList = parsed?.printers
          ? Array.isArray(parsed.printers)
            ? parsed.printers
            : [parsed.printers]
          : [];
        const printers: DetectedPrinter[] = rawList
          .filter((r) => typeof r?.name === 'string' && r.name.trim().length > 0)
          .map((r) => ({
            name: r.name!.trim(),
            isDefault: Boolean(r.isDefault),
            status: r.status || 'Ready',
          }));
        const defaultPrinter =
          printers.find((p) => p.isDefault)?.name ||
          parsed?.defaultPrinter ||
          printers[0]?.name ||
          null;
        return {
          available: printers.length > 0,
          defaultPrinter,
          printers,
        };
      }
    } catch {
      // Fall through to Get-Printer if System.Drawing fails
    }

    try {
      const { stdout } = await execFileAsync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          'Get-Printer | Select-Object Name,Default,PrinterStatus | ConvertTo-Json -Compress',
        ],
        { timeout: 2500 }
      );
      const trimmed = (stdout || '').trim();
      if (!trimmed) {
        return { available: false, defaultPrinter: null, printers: [] };
      }
      const parsed = JSON.parse(trimmed) as
        | { Name?: string; Default?: boolean; PrinterStatus?: string | number }
        | Array<{ Name?: string; Default?: boolean; PrinterStatus?: string | number }>;
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      const printers: DetectedPrinter[] = rows
        .filter((r) => typeof r?.Name === 'string' && r.Name.trim().length > 0)
        .map((r) => ({
          name: r.Name!.trim(),
          isDefault: Boolean(r.Default),
          status:
            r.PrinterStatus !== undefined && r.PrinterStatus !== null
              ? String(r.PrinterStatus)
              : 'Ready',
        }));
      const defaultPrinter =
        printers.find((p) => p.isDefault)?.name || printers[0]?.name || null;
      return {
        available: printers.length > 0,
        defaultPrinter,
        printers,
      };
    } catch {
      return { available: false, defaultPrinter: null, printers: [] };
    }
  }

  let defaultPrinter: string | null = null;
  try {
    const { stdout } = await execFileAsync('lpstat', ['-d'], { timeout: 1500 });
    const match = /system default destination:\s*(\S+)/i.exec(stdout || '');
    if (match?.[1]) defaultPrinter = match[1];
  } catch {
    // No default CUPS destination
  }

  const printers: DetectedPrinter[] = [];
  try {
    const { stdout } = await execFileAsync('lpstat', ['-p'], { timeout: 1500 });
    const lines = (stdout || '').split(/\r?\n/);
    for (const line of lines) {
      const m = /^printer\s+(\S+)\s+(?:is\s+)?(.+?)(?:\.\s|$)/i.exec(line.trim());
      if (m?.[1]) {
        const name = m[1];
        const status = (m[2] || 'Ready').trim();
        printers.push({
          name,
          isDefault: name === defaultPrinter,
          status,
        });
      }
    }
  } catch {
    // lpstat -p unavailable
  }

  if (defaultPrinter && !printers.some((p) => p.name === defaultPrinter)) {
    printers.unshift({
      name: defaultPrinter,
      isDefault: true,
      status: 'Ready',
    });
  }

  return {
    available: printers.length > 0,
    defaultPrinter: defaultPrinter || printers[0]?.name || null,
    printers,
  };
}

export async function startServer(
  options: StartServerOptions = {}
): Promise<{ port: number; server: http.Server }> {
  const paths = resolveServerPaths(options);
  const port = options.port ?? DEFAULT_PORT;
  const host = options.host || process.env.HOST || '0.0.0.0';
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  const staticPresetOpts = {
    setHeaders: (res: express.Response, filePath: string) => {
      if (filePath.endsWith('manifest.json')) {
        res.setHeader('Cache-Control', 'no-store');
      }
    },
  };

  if (paths.userPresetsDir) {
    app.use('/presets', express.static(paths.userPresetsDir, staticPresetOpts));
  }
  app.use('/presets', express.static(paths.publicPresetsDir, staticPresetOpts));
  if (paths.isProd) {
    app.use('/presets', express.static(paths.distPresetsDir, staticPresetOpts));
  }

  app.get('/api/presets', async (_req, res) => {
    try {
      const templates = await readManifest(paths);
      res.json({ templates });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load bundled presets',
      });
    }
  });

  app.post('/api/presets', async (req, res) => {
    try {
      const body = req.body as { template?: PhotoTemplate };
      const incoming = body?.template;

      if (
        !incoming ||
        typeof incoming !== 'object' ||
        typeof incoming.id !== 'string' ||
        typeof incoming.name !== 'string' ||
        !Array.isArray(incoming.slots)
      ) {
        res.status(400).json({ error: 'Invalid template payload' });
        return;
      }

      const safeId = sanitizeId(incoming.id);
      const overlayUrl = await maybeExternalizeImage(
        paths,
        incoming.overlayImageDataUrl,
        safeId,
        'overlay'
      );
      const backgroundUrl = await maybeExternalizeImage(
        paths,
        incoming.backgroundImageDataUrl,
        safeId,
        'backdrop'
      );

      const nextImageLayers = Array.isArray(incoming.imageLayers)
        ? await Promise.all(
            incoming.imageLayers.map(async (layer, idx) => ({
              ...layer,
              dataUrl:
                (await maybeExternalizeImage(paths, layer.dataUrl, safeId, `layer-${idx}`)) ||
                layer.dataUrl,
            }))
          )
        : incoming.imageLayers;

      const bundledTemplate: PhotoTemplate = {
        ...incoming,
        id: safeId,
        overlayImageDataUrl: overlayUrl,
        backgroundImageDataUrl: backgroundUrl,
        imageLayers: nextImageLayers,
        isCustom: incoming.isCustom ?? true,
        isBundled: true,
      };

      const existing = await readManifest(paths);
      const idx = existing.findIndex((t) => t.id === bundledTemplate.id);
      const updated =
        idx >= 0
          ? existing.map((t, i) => (i === idx ? bundledTemplate : t))
          : [bundledTemplate, ...existing];

      await writeManifest(paths, updated);
      res.json({ ok: true, template: bundledTemplate });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save built-in preset',
      });
    }
  });

  app.delete('/api/presets/:id', async (req, res) => {
    try {
      const safeId = sanitizeId(req.params.id || '');
      const existing = await readManifest(paths);
      const updated = existing.filter((t) => t.id !== safeId && t.id !== req.params.id);
      await writeManifest(paths, updated);
      await removeTemplateAssets(paths, safeId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete built-in preset',
      });
    }
  });

  app.get('/api/print/status', async (_req, res) => {
    const status = await detectSystemPrinters();
    res.json({ ...status, desktop: paths.isDesktop });
  });

  app.get('/api/print/bridge/windows', (_req, res) => {
    const psScript = [
      'Add-Type -AssemblyName System.Drawing',
      '$listener = New-Object System.Net.HttpListener',
      '$listener.Prefixes.Add("http://127.0.0.1:47290/")',
      '$listener.Start()',
      'Write-Host "Snappy PhotoBooth Direct Print Bridge running on http://127.0.0.1:47290"',
      'Write-Host "Keep this window open while using Snappy PhotoBooth."',
      'function Send-Json($res, $code, $obj) {',
      '  $json = ($obj | ConvertTo-Json -Compress -Depth 4)',
      '  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)',
      '  $res.StatusCode = $code',
      '  $res.ContentType = "application/json; charset=utf-8"',
      '  $res.Headers.Add("Access-Control-Allow-Origin", "*")',
      '  $res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")',
      '  $res.Headers.Add("Access-Control-Allow-Headers", "Content-Type")',
      '  $res.Headers.Add("Access-Control-Allow-Private-Network", "true")',
      '  $res.ContentLength64 = $bytes.Length',
      '  $res.OutputStream.Write($bytes, 0, $bytes.Length)',
      '  $res.OutputStream.Close()',
      '}',
      'while ($listener.IsListening) {',
      '  $ctx = $listener.GetContext()',
      '  $req = $ctx.Request',
      '  $res = $ctx.Response',
      '  try {',
      '    if ($req.HttpMethod -eq "OPTIONS") {',
      '      $res.StatusCode = 204',
      '      $res.Headers.Add("Access-Control-Allow-Origin", "*")',
      '      $res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")',
      '      $res.Headers.Add("Access-Control-Allow-Headers", "Content-Type")',
      '      $res.Headers.Add("Access-Control-Allow-Private-Network", "true")',
      '      $res.OutputStream.Close()',
      '      continue',
      '    }',
      '    if ($req.HttpMethod -eq "GET" -and $req.Url.AbsolutePath -eq "/status") {',
      '      $def = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName',
      '      $list = @()',
      '      foreach ($name in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {',
      '        $list += @{ name = $name; isDefault = ($name -eq $def); status = "Ready" }',
      '      }',
      '      Send-Json $res 200 @{ available = ($list.Count -gt 0); defaultPrinter = $def; printers = $list }',
      '      continue',
      '    }',
      '    if ($req.HttpMethod -eq "POST" -and $req.Url.AbsolutePath -eq "/print") {',
      '      $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)',
      '      $raw = $reader.ReadToEnd()',
      '      $reader.Close()',
      '      $body = $raw | ConvertFrom-Json',
      '      $dataUrl = [string]$body.dataUrl',
      '      $idx = $dataUrl.IndexOf("base64,")',
      '      if ($idx -lt 0) {',
      '        Send-Json $res 400 @{ error = "Invalid image payload" }',
      '        continue',
      '      }',
      '      $b64 = $dataUrl.Substring($idx + 7)',
      '      $imgBytes = [Convert]::FromBase64String($b64)',
      '      $ms = New-Object System.IO.MemoryStream(,$imgBytes)',
      '      $script:printImg = [System.Drawing.Image]::FromStream($ms)',
      '      $doc = New-Object System.Drawing.Printing.PrintDocument',
      '      if ($body.printerName) {',
      '        $doc.PrinterSettings.PrinterName = [string]$body.printerName',
      '      }',
      '      $copies = [int]$body.copies',
      '      if ($copies -lt 1) { $copies = 1 }',
      '      if ($copies -gt 10) { $copies = 10 }',
      '      $doc.PrinterSettings.Copies = [int16]$copies',
      '      $doc.DefaultPageSettings.Landscape = ($script:printImg.Width -gt $script:printImg.Height)',
      '      $doc.OriginAtMargins = $false',
      '      $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController',
      '      $doc.add_PrintPage({',
      '        param($sender, $e)',
      '        $bounds = $e.PageBounds',
      '        $scale = [Math]::Min($bounds.Width / $script:printImg.Width, $bounds.Height / $script:printImg.Height)',
      '        $w = [int][Math]::Round($script:printImg.Width * $scale)',
      '        $h = [int][Math]::Round($script:printImg.Height * $scale)',
      '        $x = [int][Math]::Round(($bounds.Width - $w) / 2)',
      '        $y = [int][Math]::Round(($bounds.Height - $h) / 2)',
      '        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
      '        $e.Graphics.DrawImage($script:printImg, $x, $y, $w, $h)',
      '        $e.HasMorePages = $false',
      '      })',
      '      $doc.Print()',
      '      $printerUsed = $doc.PrinterSettings.PrinterName',
      '      $doc.Dispose()',
      '      $script:printImg.Dispose()',
      '      $ms.Dispose()',
      '      Write-Host ("Printed " + $copies + " copy/copies to " + $printerUsed)',
      '      Send-Json $res 200 @{ ok = $true; printer = $printerUsed }',
      '      continue',
      '    }',
      '    Send-Json $res 404 @{ error = "Not found" }',
      '  } catch {',
      '    Send-Json $res 500 @{ error = $_.Exception.Message }',
      '  }',
      '}',
    ].join('\r\n');

    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    const bat = [
      '@echo off',
      'title Snappy PhotoBooth - Direct Print Bridge',
      'echo Starting Snappy PhotoBooth Direct Print Bridge on http://127.0.0.1:47290 ...',
      `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`,
      'pause',
      '',
    ].join('\r\n');

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="snappy-print-bridge.bat"'
    );
    res.send(bat);
  });

  app.get('/api/print/bridge/mac', (_req, res) => {
    const script = `#!/bin/bash
echo "Starting Snappy PhotoBooth Direct Print Bridge on http://127.0.0.1:47290 ..."
echo "Keep this window open while using Snappy PhotoBooth."
python3 - <<'PY'
import base64, json, os, re, subprocess, tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer

def detect_printers():
    default_p = None
    try:
        out = subprocess.check_output(["lpstat", "-d"], text=True, timeout=2)
        m = re.search(r"system default destination:\\s*(\\S+)", out)
        if m:
            default_p = m.group(1)
    except Exception:
        pass
    printers = []
    try:
        out = subprocess.check_output(["lpstat", "-p"], text=True, timeout=2)
        for line in out.splitlines():
            m = re.match(r"^printer\\s+(\\S+)\\s+(?:is\\s+)?(.+?)(?:\\.\\s|$)", line.strip())
            if m:
                name = m.group(1)
                printers.append({
                    "name": name,
                    "isDefault": name == default_p,
                    "status": (m.group(2) or "Ready").strip()
                })
    except Exception:
        pass
    if default_p and not any(p["name"] == default_p for p in printers):
        printers.insert(0, {"name": default_p, "isDefault": True, "status": "Ready"})
    return {
        "available": len(printers) > 0,
        "defaultPrinter": default_p or (printers[0]["name"] if printers else None),
        "printers": printers
    }

class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _json(self, code, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path == "/status":
            self._json(200, detect_printers())
        else:
            self._json(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/print":
            self._json(404, {"error": "Not found"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        data_url = str(body.get("dataUrl", ""))
        if "base64," not in data_url:
            self._json(400, {"error": "Invalid image payload"})
            return
        b64 = data_url.split("base64,", 1)[1]
        copies = max(1, min(10, int(body.get("copies") or 1)))
        printer = str(body.get("printerName") or "").strip()
        tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".png")
        try:
            tmp.write(base64.b64decode(b64))
            tmp.close()
            cmd = ["lp", "-n", str(copies)]
            if printer:
                cmd += ["-d", printer]
            cmd.append(tmp.name)
            subprocess.check_call(cmd, timeout=12)
            print(f"Printed {copies} copy/copies to {printer or 'default printer'}")
            self._json(200, {"ok": True, "printer": printer or None})
        except Exception as exc:
            self._json(500, {"error": str(exc)})
        finally:
            try:
                os.unlink(tmp.name)
            except Exception:
                pass

HTTPServer(("127.0.0.1", 47290), Handler).serve_forever()
PY
`;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="snappy-print-bridge.command"'
    );
    res.send(script);
  });

  app.post('/api/print', async (req, res) => {
    const body = req.body as { dataUrl?: string; copies?: number; printerName?: string };
    const match = typeof body?.dataUrl === 'string' ? DATA_URL_RE.exec(body.dataUrl) : null;
    if (!match) {
      res.status(400).json({ error: 'Invalid print image payload' });
      return;
    }

    const copies = Math.max(1, Math.min(10, Math.round(Number(body?.copies) || 1)));
    const ext = extFromMime(match[1]);
    const tempPath = path.join(os.tmpdir(), `snappy-print-${Date.now()}.${ext}`);

    try {
      const detected = await detectSystemPrinters();
      const requestedPrinter =
        typeof body?.printerName === 'string' ? body.printerName.trim() : '';
      const validPrinter = requestedPrinter
        ? detected.printers.find((p) => p.name === requestedPrinter)?.name || null
        : detected.defaultPrinter;

      await fs.writeFile(tempPath, Buffer.from(match[2], 'base64'));

      if (process.platform === 'win32') {
        const escapedPath = tempPath.replace(/'/g, "''");
        const escapedPrinter = (validPrinter || '').replace(/'/g, "''");
        const psSilentPrint = [
          'Add-Type -AssemblyName System.Drawing',
          `$script:img = [System.Drawing.Image]::FromFile('${escapedPath}')`,
          '$doc = New-Object System.Drawing.Printing.PrintDocument',
          escapedPrinter ? `$doc.PrinterSettings.PrinterName = '${escapedPrinter}'` : '',
          `$doc.PrinterSettings.Copies = [int16]${copies}`,
          '$doc.DefaultPageSettings.Landscape = ($script:img.Width -gt $script:img.Height)',
          '$doc.OriginAtMargins = $false',
          '$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController',
          '$doc.add_PrintPage({ param($s,$e); $b=$e.PageBounds; $sc=[Math]::Min($b.Width/$script:img.Width,$b.Height/$script:img.Height); $w=[int][Math]::Round($script:img.Width*$sc); $h=[int][Math]::Round($script:img.Height*$sc); $x=[int][Math]::Round(($b.Width-$w)/2); $y=[int][Math]::Round(($b.Height-$h)/2); $e.Graphics.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $e.Graphics.DrawImage($script:img,$x,$y,$w,$h); $e.HasMorePages=$false })',
          '$doc.Print()',
          '$doc.Dispose()',
          '$script:img.Dispose()',
        ]
          .filter(Boolean)
          .join('; ');
        const encodedCmd = Buffer.from(psSilentPrint, 'utf16le').toString('base64');
        await execFileAsync(
          'powershell',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCmd],
          { timeout: 15000 }
        );
      } else {
        const args = ['-n', String(copies)];
        if (validPrinter) {
          args.push('-d', validPrinter);
        }
        args.push(tempPath);
        await execFileAsync('lp', args, { timeout: 10000 });
      }
      res.json({ ok: true, printer: validPrinter });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Direct OS printing unavailable',
      });
    } finally {
      await fs.unlink(tempPath).catch(() => undefined);
    }
  });

  if (!paths.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(paths.distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(paths.distDir, 'index.html'));
    });
  }

  return await new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      console.log(`Snappy PhotoBooth server running on http://${host}:${boundPort}`);
      resolve({ port: boundPort, server });
    });
    server.on('error', reject);
  });
}

if (process.env.SNAPPY_EMBEDDED !== '1') {
  void startServer();
}
