import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export interface PickDirectoryResult {
  ok: boolean
  cancelled: boolean
  path?: string
  error?: string
}

function expandInitialDir(raw?: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) return ''
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return resolve(trimmed)
}

async function resolveExistingDir(raw?: string): Promise<string> {
  const expanded = expandInitialDir(raw)
  if (!expanded) return ''
  try {
    const st = await stat(expanded)
    return st.isDirectory() ? expanded : ''
  } catch {
    return ''
  }
}

function runCommandStdout(
  cmd: string,
  args: string[],
  timeoutMs = 180_000,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (res: { code: number | null; stdout: string; stderr: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(res)
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      finish({ code: null, stdout, stderr: `${stderr}\nDialog timed out` })
    }, timeoutMs)

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8')
    })
    child.on('error', (err) => {
      finish({ code: null, stdout, stderr: err.message })
    })
    child.on('close', (code) => {
      finish({ code, stdout, stderr })
    })
  })
}

const WIN_FOLDER_DIALOG_CS = `
using System;
using System.Runtime.InteropServices;

public static class CreateFlowFolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  private class FileOpenDialog {}

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes();
    void SetFileTypeIndex();
    void GetFileTypeIndex();
    void Advise();
    void Unadvise();
    void SetOptions(uint fos);
    void GetOptions(out uint fos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
  }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IShellItem {
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes();
    void Compare();
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
  private static extern int SHCreateItemFromParsingName(
    [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
    IntPtr pbc,
    [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
    out IShellItem ppv
  );

  public static string Pick(string initialDir, string title) {
    var dlg = (IFileOpenDialog)new FileOpenDialog();
    uint opts;
    dlg.GetOptions(out opts);
    // FOS_PICKFOLDERS (0x20) | FOS_FORCEFILESYSTEM (0x40) | FOS_PATHMUSTEXIST (0x800)
    dlg.SetOptions(opts | 0x20u | 0x40u | 0x800u);
    if (!string.IsNullOrEmpty(title)) {
      dlg.SetTitle(title);
    }
    if (!string.IsNullOrEmpty(initialDir)) {
      IShellItem folder;
      var iid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
      if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, iid, out folder) == 0 && folder != null) {
        dlg.SetFolder(folder);
      }
    }
    int hr = dlg.Show(IntPtr.Zero);
    if (hr != 0) return "";
    IShellItem item;
    dlg.GetResult(out item);
    if (item == null) return "";
    string path;
    // SIGDN_FILESYSPATH = 0x80058000
    item.GetDisplayName(0x80058000u, out path);
    return path ?? "";
  }
}
`

function psSingleQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`
}

/**
 * Opens the native OS folder picker dialog and returns the selected directory path.
 * Works seamlessly in both Tauri desktop and browser dev mode via the local sidecar.
 */
export async function pickSystemDirectory(opts: {
  initialDir?: string
  title?: string
} = {}): Promise<PickDirectoryResult> {
  const initialDir = await resolveExistingDir(opts.initialDir)
  const title = (opts.title || '选择目录').trim()

  if (process.platform === 'win32') {
    const script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      `$cs = @'\n${WIN_FOLDER_DIALOG_CS}\n'@`,
      'Add-Type -TypeDefinition $cs -Language CSharp',
      `$picked = [CreateFlowFolderPicker]::Pick(${psSingleQuote(initialDir)}, ${psSingleQuote(title)})`,
      'if ($picked) { [Console]::Out.Write($picked) }',
    ].join('\n')

    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const res = await runCommandStdout('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-EncodedCommand',
      encoded,
    ])
    const picked = res.stdout.trim()
    if (picked) {
      return { ok: true, cancelled: false, path: picked }
    }
    if (res.code !== 0 && res.stderr.trim()) {
      return { ok: false, cancelled: false, error: res.stderr.trim() }
    }
    return { ok: true, cancelled: true }
  }

  if (process.platform === 'darwin') {
    const promptPart = `with prompt "${title.replace(/"/g, '\\"')}"`
    const locPart = initialDir ? ` default location POSIX file "${initialDir.replace(/"/g, '\\"')}"` : ''
    const res = await runCommandStdout('osascript', [
      '-e',
      `POSIX path of (choose folder ${promptPart}${locPart})`,
    ])
    const picked = res.stdout.trim().replace(/\/+$/, '')
    if (picked) return { ok: true, cancelled: false, path: picked }
    return { ok: true, cancelled: true }
  }

  // Linux: try zenity then kdialog
  const zenity = await runCommandStdout('zenity', [
    '--file-selection',
    '--directory',
    `--title=${title}`,
    ...(initialDir ? [`--filename=${initialDir}/`] : []),
  ])
  if (zenity.stdout.trim()) {
    return { ok: true, cancelled: false, path: zenity.stdout.trim() }
  }
  const kdialog = await runCommandStdout('kdialog', [
    '--getexistingdirectory',
    initialDir || homedir(),
    '--title',
    title,
  ])
  if (kdialog.stdout.trim()) {
    return { ok: true, cancelled: false, path: kdialog.stdout.trim() }
  }
  return { ok: true, cancelled: true }
}

/**
 * Opens the native OS "Save File" dialog and returns the chosen file path.
 * Works seamlessly in both Tauri desktop and browser dev mode via the local sidecar.
 */
export async function pickSystemSaveFile(opts: {
  initialDir?: string
  defaultFileName?: string
  title?: string
  filter?: string
  defaultExt?: string
} = {}): Promise<PickDirectoryResult> {
  const initialDir = await resolveExistingDir(opts.initialDir)
  const title = (opts.title || '保存文件').trim()
  const defaultFileName = (opts.defaultFileName || 'document.pdf').trim()
  const filter = (opts.filter || 'PDF 文件 (*.pdf)|*.pdf|所有文件 (*.*)|*.*').trim()
  const defaultExt = (opts.defaultExt || 'pdf').replace(/^\.+/, '').trim()

  if (process.platform === 'win32') {
    const script = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$dlg = New-Object System.Windows.Forms.SaveFileDialog',
      `$dlg.Title = ${psSingleQuote(title)}`,
      `$dlg.Filter = ${psSingleQuote(filter)}`,
      `$dlg.DefaultExt = ${psSingleQuote(defaultExt)}`,
      '$dlg.AddExtension = $true',
      '$dlg.OverwritePrompt = $true',
      `$dlg.FileName = ${psSingleQuote(defaultFileName)}`,
      initialDir ? `$dlg.InitialDirectory = ${psSingleQuote(initialDir)}` : '',
      '$res = $dlg.ShowDialog()',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) { [Console]::Out.Write($dlg.FileName) }',
    ]
      .filter(Boolean)
      .join('\n')

    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const res = await runCommandStdout('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-EncodedCommand',
      encoded,
    ])
    const picked = res.stdout.trim()
    if (picked) {
      return { ok: true, cancelled: false, path: picked }
    }
    if (res.code !== 0 && res.stderr.trim()) {
      return { ok: false, cancelled: false, error: res.stderr.trim() }
    }
    return { ok: true, cancelled: true }
  }

  if (process.platform === 'darwin') {
    const promptPart = `with prompt "${title.replace(/"/g, '\\"')}"`
    const namePart = ` default name "${defaultFileName.replace(/"/g, '\\"')}"`
    const locPart = initialDir ? ` default location POSIX file "${initialDir.replace(/"/g, '\\"')}"` : ''
    const res = await runCommandStdout('osascript', [
      '-e',
      `POSIX path of (choose file name ${promptPart}${namePart}${locPart})`,
    ])
    const picked = res.stdout.trim()
    if (picked) return { ok: true, cancelled: false, path: picked }
    return { ok: true, cancelled: true }
  }

  // Linux: try zenity then kdialog
  const defaultPath = initialDir ? join(initialDir, defaultFileName) : defaultFileName
  const zenity = await runCommandStdout('zenity', [
    '--file-selection',
    '--save',
    '--confirm-overwrite',
    `--title=${title}`,
    `--filename=${defaultPath}`,
  ])
  if (zenity.stdout.trim()) {
    return { ok: true, cancelled: false, path: zenity.stdout.trim() }
  }
  const kdialog = await runCommandStdout('kdialog', [
    '--getsavefilename',
    defaultPath,
    '--title',
    title,
  ])
  if (kdialog.stdout.trim()) {
    return { ok: true, cancelled: false, path: kdialog.stdout.trim() }
  }
  return { ok: true, cancelled: true }
}
