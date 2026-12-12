const { runPowerShell } = require('./systemActions');

const WINRT_BT_PREAMBLE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]

function Await-WinRt([object]$WinRtTask, [Type]$ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioState,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioKind,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceInformation,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceInformationKind,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceInformationUpdate,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceWatcher,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceWatcherStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DevicePairingResult,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DevicePairingResultStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceUnpairingResult,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceUnpairingResultStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.BluetoothDevice,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.BluetoothLEDevice,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.BluetoothConnectionStatus,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.BluetoothCacheMode,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceServicesResult,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.Rfcomm.RfcommDeviceServicesResult,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null

function Get-BtAqsFilter([bool]$PairedOnly) {
  $proto = '(System.Devices.Aep.ProtocolId:="{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}" OR System.Devices.Aep.ProtocolId:="{bb7bb05e-5972-42b5-94fc-76eaa7084d49}")'
  if ($PairedOnly) {
    return "System.Devices.Aep.IsPaired:=System.StructuredQueryType.Boolean#True AND $proto"
  }
  return $proto
}

function Get-BtPropsList {
  $props = [System.Collections.Generic.List[string]]::new()
  $props.Add('System.Devices.Aep.DeviceAddress')
  $props.Add('System.Devices.Aep.IsConnected')
  $props.Add('System.Devices.Aep.IsPaired')
  $props.Add('System.Devices.Aep.CanPair')
  $props.Add('System.Devices.Aep.Category')
  $props.Add('System.Devices.Aep.ProtocolId')
  return ,$props
}

function Convert-AepDevice($d) {
  $pm = @{}
  foreach ($kv in $d.Properties) {
    $pm[$kv.Key] = $kv.Value
  }
  $protoStr = [string]$pm['System.Devices.Aep.ProtocolId']
  $addrStr = [string]$pm['System.Devices.Aep.DeviceAddress']
  $catRaw = $pm['System.Devices.Aep.Category']
  $catStr = if ($catRaw) { ($catRaw -join ',') } else { '' }
  $isPaired = if ($null -ne $pm['System.Devices.Aep.IsPaired']) { [bool]$pm['System.Devices.Aep.IsPaired'] } else { [bool]$d.Pairing.IsPaired }
  $isConnected = if ($null -ne $pm['System.Devices.Aep.IsConnected']) { [bool]$pm['System.Devices.Aep.IsConnected'] } else { $false }
  $canPair = if ($null -ne $pm['System.Devices.Aep.CanPair']) { [bool]$pm['System.Devices.Aep.CanPair'] } else { [bool]$d.Pairing.CanPair }
  return [PSCustomObject]@{
    id = [string]$d.Id
    name = if ([string]::IsNullOrWhiteSpace($d.Name)) { $addrStr } else { [string]$d.Name }
    rawName = [string]$d.Name
    address = $addrStr
    isPaired = $isPaired
    isConnected = $isConnected
    canPair = $canPair
    category = $catStr
    protocol = if ($protoStr -like '*bb7bb05e*') { 'BLE' } else { 'Classic' }
  }
}

function Get-BluetoothRadio {
  $radios = Await-WinRt ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
  foreach ($r in $radios) {
    if ($r.Kind -eq [Windows.Devices.Radios.RadioKind]::Bluetooth) {
      return $r
    }
  }
  return $null
}

function Format-BtAddress([UInt64]$AddrNum) {
  if ($AddrNum -le 0) { return '' }
  $hex = '{0:x12}' -f $AddrNum
  return ($hex -replace '(.{2})(?!$)', '$1:').ToLowerInvariant()
}

function Convert-BtInterfaceDevice($d, [string]$Proto) {
  $bt = $null
  try {
    if ($Proto -eq 'BLE') {
      $bt = Await-WinRt ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromIdAsync($d.Id)) ([Windows.Devices.Bluetooth.BluetoothLEDevice])
    } else {
      $bt = Await-WinRt ([Windows.Devices.Bluetooth.BluetoothDevice]::FromIdAsync($d.Id)) ([Windows.Devices.Bluetooth.BluetoothDevice])
    }
    $addrStr = if ($bt) { Format-BtAddress $bt.BluetoothAddress } else { '' }
    if (-not $addrStr -and $d.Id -match '([0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5})$') {
      $addrStr = $Matches[1].ToLowerInvariant()
    }
    $isConn = if ($bt) { $bt.ConnectionStatus -eq [Windows.Devices.Bluetooth.BluetoothConnectionStatus]::Connected } else { $false }
    $isPaired = if ($bt -and $bt.DeviceInformation) { [bool]$bt.DeviceInformation.Pairing.IsPaired } else { [bool]$d.Pairing.IsPaired }
    $canPair = if ($bt -and $bt.DeviceInformation) { [bool]$bt.DeviceInformation.Pairing.CanPair } else { [bool]$d.Pairing.CanPair }
    $rawName = if ($bt -and -not [string]::IsNullOrWhiteSpace($bt.Name)) { [string]$bt.Name } else { [string]$d.Name }
    return [PSCustomObject]@{
      id = [string]$d.Id
      name = if ([string]::IsNullOrWhiteSpace($rawName)) { $addrStr } else { $rawName }
      rawName = $rawName
      address = $addrStr
      isPaired = $isPaired
      isConnected = $isConn
      canPair = $canPair
      category = ''
      protocol = $Proto
    }
  } finally {
    if ($bt) { $bt.Dispose() }
  }
}

function Get-PairedBluetoothDevices {
  $byId = @{}
  $classicSel = [Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($true)
  $classicCol = Await-WinRt ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($classicSel)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
  foreach ($d in $classicCol) {
    $item = Convert-BtInterfaceDevice $d 'Classic'
    $byId[$item.id] = $item
  }
  $bleSel = [Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($true)
  $bleCol = Await-WinRt ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($bleSel)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
  foreach ($d in $bleCol) {
    if (-not $byId.ContainsKey([string]$d.Id)) {
      $item = Convert-BtInterfaceDevice $d 'BLE'
      $byId[$item.id] = $item
    }
  }
  return @($byId.Values)
}

function Scan-NearbyBluetoothDevices([int]$DurationMs = 4500, [bool]$IncludeUnnamed = $false) {
  if (-not ('RulaxBtWatcherSink' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Reflection;

public class RulaxBtWatcherSink {
    private readonly object _gate = new object();
    private readonly Dictionary<string, object> _found = new Dictionary<string, object>();

    public void OnAdded(object sender, object dev) {
        if (dev == null) return;
        try {
            PropertyInfo idProp = dev.GetType().GetProperty("Id");
            if (idProp == null) return;
            string id = idProp.GetValue(dev, null) as string;
            if (string.IsNullOrEmpty(id)) return;
            lock (_gate) {
                _found[id] = dev;
            }
        } catch {}
    }

    public void OnUpdated(object sender, object upd) {
        if (upd == null) return;
        try {
            PropertyInfo idProp = upd.GetType().GetProperty("Id");
            if (idProp == null) return;
            string id = idProp.GetValue(upd, null) as string;
            if (string.IsNullOrEmpty(id)) return;
            lock (_gate) {
                object existing;
                if (_found.TryGetValue(id, out existing) && existing != null) {
                    MethodInfo updMethod = existing.GetType().GetMethod("Update");
                    if (updMethod != null) {
                        updMethod.Invoke(existing, new object[] { upd });
                    }
                }
            }
        } catch {}
    }

    public object[] Snapshot() {
        lock (_gate) {
            object[] items = new object[_found.Count];
            _found.Values.CopyTo(items, 0);
            return items;
        }
    }
}
"@
  }

  $aqs = Get-BtAqsFilter $false
  $props = Get-BtPropsList
  $watcher = [Windows.Devices.Enumeration.DeviceInformation]::CreateWatcher($aqs, $props, [Windows.Devices.Enumeration.DeviceInformationKind]::AssociationEndpoint)
  $sink = [RulaxBtWatcherSink]::new()

  $addedHandlerType = [Windows.Foundation.TypedEventHandler[Windows.Devices.Enumeration.DeviceWatcher, Windows.Devices.Enumeration.DeviceInformation]]
  $updatedHandlerType = [Windows.Foundation.TypedEventHandler[Windows.Devices.Enumeration.DeviceWatcher, Windows.Devices.Enumeration.DeviceInformationUpdate]]
  $onAdded = [Delegate]::CreateDelegate($addedHandlerType, $sink, $sink.GetType().GetMethod('OnAdded'))
  $onUpdated = [Delegate]::CreateDelegate($updatedHandlerType, $sink, $sink.GetType().GetMethod('OnUpdated'))

  $addedToken = $null
  $updatedToken = $null

  try {
    $addedToken = $watcher.add_Added($onAdded)
    $updatedToken = $watcher.add_Updated($onUpdated)
    $watcher.Start()
    $elapsed = 0
    while ($elapsed -lt $DurationMs) {
      Start-Sleep -Milliseconds 250
      $elapsed += 250
    }
  } finally {
    try {
      if ($watcher.Status -eq [Windows.Devices.Enumeration.DeviceWatcherStatus]::Started -or
          $watcher.Status -eq [Windows.Devices.Enumeration.DeviceWatcherStatus]::EnumerationCompleted) {
        $watcher.Stop()
      }
    } catch {}
    if ($null -ne $addedToken) {
      try { $watcher.remove_Added($addedToken) } catch {}
    }
    if ($null -ne $updatedToken) {
      try { $watcher.remove_Updated($updatedToken) } catch {}
    }
  }

  $merged = @{}
  foreach ($p in (Get-PairedBluetoothDevices)) {
    $merged[$p.id] = $p
  }
  foreach ($dev in $sink.Snapshot()) {
    $item = Convert-AepDevice $dev
    if (-not $IncludeUnnamed -and [string]::IsNullOrWhiteSpace($item.rawName) -and -not $item.isPaired) {
      continue
    }
    $merged[$item.id] = $item
  }
  return @($merged.Values | Sort-Object -Property @{Expression={$_.isConnected};Descending=$true}, @{Expression={$_.isPaired};Descending=$true}, name)
}

function Resolve-TargetBluetooth([string]$Target, [bool]$AllowScan = $false) {
  $clean = $Target.Trim()
  $normAddr = ($clean -replace '[:-]', '').ToLowerInvariant()
  $lower = $clean.ToLowerInvariant()

  $candidates = @(Get-PairedBluetoothDevices)
  $match = $candidates | Where-Object {
    $_.id -eq $clean -or
    ($normAddr.Length -eq 12 -and ($_.address -replace '[:-]', '').ToLowerInvariant() -eq $normAddr) -or
    $_.name.ToLowerInvariant() -eq $lower
  } | Select-Object -First 1

  if (-not $match) {
    $match = $candidates | Where-Object {
      $_.name.ToLowerInvariant().Contains($lower)
    } | Select-Object -First 1
  }

  if (-not $match -and $AllowScan) {
    $scanned = @(Scan-NearbyBluetoothDevices 4200 $false)
    $match = $scanned | Where-Object {
      $_.id -eq $clean -or
      ($normAddr.Length -eq 12 -and ($_.address -replace '[:-]', '').ToLowerInvariant() -eq $normAddr) -or
      $_.name.ToLowerInvariant() -eq $lower
    } | Select-Object -First 1

    if (-not $match) {
      $match = $scanned | Where-Object {
        $_.name.ToLowerInvariant().Contains($lower)
      } | Select-Object -First 1
    }
  }

  return $match
}
`;

const BT_AUDIO_KS_CSHARP = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RulaxBtAudioControl {
    [StructLayout(LayoutKind.Sequential)]
    struct PROPERTYKEY { public Guid fmtid; public uint pid; }

    [StructLayout(LayoutKind.Sequential)]
    struct PROPVARIANT { public ushort vt, r1, r2, r3; public IntPtr p, p2; }

    [StructLayout(LayoutKind.Sequential)]
    struct KSPROPERTY { public Guid Set; public uint Id; public uint Flags; }

    [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore {
        int GetCount(out uint cProps);
        int GetAt(uint iProp, out PROPERTYKEY pkey);
        int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        int Commit();
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        int OpenPropertyStore(int stgmAccess, out IPropertyStore ppProperties);
        int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
        int GetState(out uint pdwState);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection {
        int GetCount(out uint pcDevices);
        int Item(uint nDevice, out IMMDevice ppDevice);
    }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
        int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumeratorCom {}

    [Guid("2A07407E-6497-4A18-9787-32F79BD0D98F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDeviceTopology {
        int GetConnectorCount(out uint pCount);
        int GetConnector(uint nIndex, out IConnector ppConnector);
    }

    [Guid("9c2c4058-23f5-41de-877a-df3af236a09e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IConnector {
        int GetType(out int pType);
        int GetDataFlow(out int pFlow);
        int ConnectTo(IConnector pConnectTo);
        int Disconnect();
        int IsConnected(out bool pbConnected);
        int GetConnectedTo(out IConnector ppConTo);
        int GetConnectorIdConnectedTo([MarshalAs(UnmanagedType.LPWStr)] out string ppwstrConnectorId);
        int GetDeviceIdConnectedTo([MarshalAs(UnmanagedType.LPWStr)] out string ppwstrDeviceId);
    }

    [Guid("28F54685-06FD-11D2-B27A-00A0C9223196"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IKsControl {
        int KsProperty(IntPtr Property, uint PropertyLength, IntPtr PropertyData, uint DataLength, out uint BytesReturned);
    }

    static PROPERTYKEY PKEY_Device_FriendlyName = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
    static PROPERTYKEY PKEY_DeviceInterface_FriendlyName = new PROPERTYKEY { fmtid = new Guid("026e516e-b814-414b-83cd-856d6fef4822"), pid = 2 };
    static Guid KSPROPSETID_BtAudio = new Guid("7FA06C40-B8F6-4C7E-8556-E8C33A12E54D");

    static string ReadProp(IPropertyStore ps, PROPERTYKEY key) {
        try {
            PROPVARIANT pv;
            if (ps.GetValue(ref key, out pv) == 0 && pv.vt == 31 && pv.p != IntPtr.Zero) {
                return Marshal.PtrToStringUni(pv.p) ?? "";
            }
        } catch {}
        return "";
    }

    public static int TriggerAudioDevice(string targetName, string targetAddress, bool connect) {
        int triggered = 0;
        string lowerName = (targetName ?? "").Trim().ToLowerInvariant();
        string normAddr = (targetAddress ?? "").Replace(":", "").Replace("-", "").Trim().ToLowerInvariant();

        var en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
        IMMDeviceCollection col;
        if (en.EnumAudioEndpoints(2, 0x0F, out col) != 0 || col == null) return 0;

        uint count = 0;
        col.GetCount(out count);
        for (uint i = 0; i < count; i++) {
            IMMDevice dev = null;
            try {
                if (col.Item(i, out dev) != 0 || dev == null) continue;
                IPropertyStore ps = null;
                if (dev.OpenPropertyStore(0, out ps) != 0 || ps == null) continue;
                string fn = ReadProp(ps, PKEY_Device_FriendlyName).ToLowerInvariant();
                string ifn = ReadProp(ps, PKEY_DeviceInterface_FriendlyName).ToLowerInvariant();
                string devId = "";
                dev.GetId(out devId);

                bool matched = (!string.IsNullOrEmpty(lowerName) && (fn.Contains(lowerName) || ifn.Contains(lowerName)))
                    || (!string.IsNullOrEmpty(normAddr) && (devId ?? "").Replace(":", "").Replace("-", "").ToLowerInvariant().Contains(normAddr));
                if (!matched) continue;

                Guid topoIid = typeof(IDeviceTopology).GUID;
                object topoObj = null;
                if (dev.Activate(ref topoIid, 23, IntPtr.Zero, out topoObj) != 0 || topoObj == null) continue;
                var topo = (IDeviceTopology)topoObj;
                uint cc = 0;
                topo.GetConnectorCount(out cc);
                for (uint c = 0; c < cc; c++) {
                    IConnector conn = null;
                    if (topo.GetConnector(c, out conn) != 0 || conn == null) continue;
                    string remoteDevId = null;
                    if (conn.GetDeviceIdConnectedTo(out remoteDevId) != 0 || string.IsNullOrEmpty(remoteDevId)) continue;

                    IMMDevice topoDev = null;
                    if (en.GetDevice(remoteDevId, out topoDev) != 0 || topoDev == null) continue;
                    Guid ksIid = typeof(IKsControl).GUID;
                    object ksObj = null;
                    if (topoDev.Activate(ref ksIid, 23, IntPtr.Zero, out ksObj) != 0 || ksObj == null) continue;
                    var ks = (IKsControl)ksObj;

                    var prop = new KSPROPERTY {
                        Set = KSPROPSETID_BtAudio,
                        Id = connect ? 0u : 1u,
                        Flags = 1u
                    };
                    IntPtr ptr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(KSPROPERTY)));
                    try {
                        Marshal.StructureToPtr(prop, ptr, false);
                        uint bytesRet = 0;
                        int hr = ks.KsProperty(ptr, (uint)Marshal.SizeOf(typeof(KSPROPERTY)), IntPtr.Zero, 0, out bytesRet);
                        if (hr == 0) triggered++;
                    } finally {
                        Marshal.FreeHGlobal(ptr);
                    }
                }
            } catch {}
        }
        return triggered;
    }
}
"@
`;

function parseJsonOutput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const start = text.indexOf('{');
  const arrStart = text.indexOf('[');
  const idx = start === -1 ? arrStart : arrStart === -1 ? start : Math.min(start, arrStart);
  if (idx === -1) return null;
  return JSON.parse(text.slice(idx));
}

async function getBluetoothStatus() {
  const script = `
${WINRT_BT_PREAMBLE}
$radio = Get-BluetoothRadio
$paired = @(Get-PairedBluetoothDevices)
$payload = [PSCustomObject]@{
  available = ($null -ne $radio)
  radioName = if ($radio) { [string]$radio.Name } else { '' }
  radioState = if ($radio) { [string]$radio.State } else { 'Unavailable' }
  pairedCount = $paired.Count
  connectedCount = @($paired | Where-Object { $_.isConnected }).Count
  devices = $paired
}
$payload | ConvertTo-Json -Depth 5 -Compress
`;
  const raw = await runPowerShell(script, {}, 18000);
  const data = parseJsonOutput(raw);
  if (!data) {
    return { confirmed: false, error: 'Could not read Windows Bluetooth status.' };
  }
  const devices = Array.isArray(data.devices) ? data.devices : [];
  const connectedNames = devices.filter((d) => d.isConnected).map((d) => d.name);
  const summary = !data.available
    ? 'No Bluetooth adapter was detected on this Windows device.'
    : connectedNames.length > 0
    ? `Bluetooth is ${data.radioState} with ${connectedNames.length} connected device(s): ${connectedNames.join(', ')}.`
    : `Bluetooth is ${data.radioState} with ${devices.length} paired device(s) and 0 currently connected.`;

  return {
    confirmed: true,
    summary,
    data: {
      available: Boolean(data.available),
      radioName: data.radioName || '',
      radioState: data.radioState || 'Unknown',
      pairedCount: devices.length,
      connectedCount: connectedNames.length,
      devices
    }
  };
}

async function setBluetoothPower(args = {}) {
  const enabled = Boolean(args.enabled);
  const targetState = enabled ? 'On' : 'Off';
  const script = `
${WINRT_BT_PREAMBLE}
$radio = Get-BluetoothRadio
if (-not $radio) {
  [PSCustomObject]@{ ok = $false; code = 'NO_BLUETOOTH_ADAPTER'; error = 'No Bluetooth radio adapter was found on this Windows PC.' } | ConvertTo-Json -Compress
  exit 0
}
$desired = if ($env:RULAX_BT_POWER -eq 'On') { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
$status = Await-WinRt ($radio.SetStateAsync($desired)) ([Windows.Devices.Radios.RadioAccessStatus])
Start-Sleep -Milliseconds 500
$radioAfter = Get-BluetoothRadio
[PSCustomObject]@{
  ok = ($status -eq [Windows.Devices.Radios.RadioAccessStatus]::Allowed)
  accessStatus = [string]$status
  radioName = [string]$radioAfter.Name
  radioState = [string]$radioAfter.State
} | ConvertTo-Json -Compress
`;
  const raw = await runPowerShell(script, { RULAX_BT_POWER: targetState }, 15000);
  const data = parseJsonOutput(raw);
  if (!data || !data.ok) {
    return {
      confirmed: false,
      code: data?.code || 'BLUETOOTH_POWER_FAILED',
      error: data?.error || `Could not turn Bluetooth ${targetState} (access status: ${data?.accessStatus || 'Unknown'}).`
    };
  }
  return {
    confirmed: true,
    summary: `Turned Windows Bluetooth ${data.radioState === 'On' ? 'on' : 'off'} (${data.radioName}).`,
    data: {
      radioName: data.radioName,
      radioState: data.radioState,
      enabled: data.radioState === 'On'
    }
  };
}

async function scanBluetoothDevices(args = {}) {
  const durationMs = Math.min(Math.max(Number(args.timeoutMs) || 4500, 2000), 10000);
  const includeUnnamed = Boolean(args.includeUnnamed);
  const script = `
${WINRT_BT_PREAMBLE}
$radio = Get-BluetoothRadio
if (-not $radio) {
  [PSCustomObject]@{ ok = $false; code = 'NO_BLUETOOTH_ADAPTER'; error = 'No Bluetooth adapter was found on this Windows computer.' } | ConvertTo-Json -Compress
  exit 0
}
if ($radio.State -ne [Windows.Devices.Radios.RadioState]::On) {
  [PSCustomObject]@{ ok = $false; code = 'BLUETOOTH_OFF'; radioState = [string]$radio.State; error = 'Windows Bluetooth radio is currently turned off. Turn Bluetooth on before scanning for nearby devices.' } | ConvertTo-Json -Compress
  exit 0
}
$dur = [int]$env:RULAX_BT_SCAN_MS
$incUnnamed = ($env:RULAX_BT_INCLUDE_UNNAMED -eq 'true')
$devices = @(Scan-NearbyBluetoothDevices $dur $incUnnamed)
[PSCustomObject]@{
  ok = $true
  radioName = [string]$radio.Name
  radioState = [string]$radio.State
  count = $devices.Count
  devices = $devices
} | ConvertTo-Json -Depth 5 -Compress
`;
  const raw = await runPowerShell(
    script,
    {
      RULAX_BT_SCAN_MS: String(durationMs),
      RULAX_BT_INCLUDE_UNNAMED: includeUnnamed ? 'true' : 'false'
    },
    durationMs + 15000
  );
  const data = parseJsonOutput(raw);
  if (!data || !data.ok) {
    return {
      confirmed: false,
      code: data?.code || 'BLUETOOTH_SCAN_FAILED',
      error: data?.error || 'Bluetooth scan did not complete.'
    };
  }
  const devices = Array.isArray(data.devices) ? data.devices : [];
  const names = devices.slice(0, 8).map((d) => `${d.name}${d.isConnected ? ' (connected)' : d.isPaired ? ' (paired)' : ''}`);
  return {
    confirmed: true,
    summary:
      devices.length > 0
        ? `Found ${devices.length} Bluetooth device(s): ${names.join(', ')}${devices.length > 8 ? ', ...' : ''}.`
        : 'Bluetooth scan completed; no named nearby or paired Bluetooth devices were detected.',
    data: {
      radioName: data.radioName,
      radioState: data.radioState,
      count: devices.length,
      devices
    }
  };
}

async function connectBluetoothDevice(args = {}) {
  const target = String(args.device || '').trim();
  if (!target) {
    return { confirmed: false, error: 'Bluetooth device name, address, or ID is required.' };
  }
  const autoEnableRadio = args.autoEnableRadio !== false;
  const script = `
${WINRT_BT_PREAMBLE}
${BT_AUDIO_KS_CSHARP}

$target = $env:RULAX_BT_TARGET
$autoEnable = ($env:RULAX_BT_AUTO_ENABLE -eq 'true')
$radio = Get-BluetoothRadio
if (-not $radio) {
  [PSCustomObject]@{ ok = $false; code = 'NO_BLUETOOTH_ADAPTER'; error = 'No Bluetooth adapter was found on this Windows computer.' } | ConvertTo-Json -Compress
  exit 0
}
$radioTurnedOn = $false
if ($radio.State -ne [Windows.Devices.Radios.RadioState]::On) {
  if (-not $autoEnable) {
    [PSCustomObject]@{ ok = $false; code = 'BLUETOOTH_OFF'; error = 'Windows Bluetooth is currently turned off. Turn Bluetooth on first.' } | ConvertTo-Json -Compress
    exit 0
  }
  $st = Await-WinRt ($radio.SetStateAsync([Windows.Devices.Radios.RadioState]::On)) ([Windows.Devices.Radios.RadioAccessStatus])
  if ($st -ne [Windows.Devices.Radios.RadioAccessStatus]::Allowed) {
    [PSCustomObject]@{ ok = $false; code = 'BLUETOOTH_OFF'; error = 'Could not turn on Windows Bluetooth radio automatically.' } | ConvertTo-Json -Compress
    exit 0
  }
  $radioTurnedOn = $true
  Start-Sleep -Milliseconds 1200
}

$dev = Resolve-TargetBluetooth $target $true
if (-not $dev) {
  [PSCustomObject]@{ ok = $false; code = 'DEVICE_NOT_FOUND'; error = "No paired or nearby Bluetooth device matching '$target' was found." } | ConvertTo-Json -Compress
  exit 0
}
if (-not $dev.isPaired) {
  [PSCustomObject]@{ ok = $false; code = 'PAIRING_REQUIRED'; device = $dev; error = "Bluetooth device '$($dev.name)' is not paired with Windows yet. Pair it first before connecting." } | ConvertTo-Json -Depth 4 -Compress
  exit 0
}

$method = 'winrt'
$audioTriggers = 0
$gattServicesCount = 0

if ($dev.protocol -eq 'BLE') {
  $method = 'ble_gatt'
  try {
    $le = Await-WinRt ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromIdAsync($dev.id)) ([Windows.Devices.Bluetooth.BluetoothLEDevice])
    if ($le) {
      $svcRes = Await-WinRt ($le.GetGattServicesAsync([Windows.Devices.Bluetooth.BluetoothCacheMode]::Uncached)) ([Windows.Devices.Bluetooth.GenericAttributeProfile.GattDeviceServicesResult])
      if ($svcRes -and $svcRes.Services) {
        $gattServicesCount = $svcRes.Services.Count
      }
      $le.Dispose()
    }
  } catch {}
} else {
  $audioTriggers = [RulaxBtAudioControl]::TriggerAudioDevice($dev.name, $dev.address, $true)
  if ($audioTriggers -gt 0) {
    $method = 'audio_ks_reconnect'
  } else {
    $method = 'rfcomm_inquiry'
    try {
      $bt = Await-WinRt ([Windows.Devices.Bluetooth.BluetoothDevice]::FromIdAsync($dev.id)) ([Windows.Devices.Bluetooth.BluetoothDevice])
      if ($bt) {
        $rf = Await-WinRt ($bt.GetRfcommServicesAsync([Windows.Devices.Bluetooth.BluetoothCacheMode]::Uncached)) ([Windows.Devices.Bluetooth.Rfcomm.RfcommDeviceServicesResult])
        $bt.Dispose()
      }
    } catch {}
  }
}

$finalDev = $dev
for ($i = 0; $i -lt 8; $i++) {
  Start-Sleep -Milliseconds 600
  $refreshed = Resolve-TargetBluetooth $dev.id $false
  if ($refreshed) {
    $finalDev = $refreshed
    if ($finalDev.isConnected) { break }
  }
}

[PSCustomObject]@{
  ok = [bool]($finalDev.isConnected)
  connected = [bool]($finalDev.isConnected)
  radioTurnedOn = $radioTurnedOn
  method = $method
  audioTriggers = $audioTriggers
  gattServicesCount = $gattServicesCount
  device = $finalDev
} | ConvertTo-Json -Depth 5 -Compress
`;
  const raw = await runPowerShell(
    script,
    {
      RULAX_BT_TARGET: target,
      RULAX_BT_AUTO_ENABLE: autoEnableRadio ? 'true' : 'false'
    },
    30000
  );
  const data = parseJsonOutput(raw);
  if (!data) {
    return { confirmed: false, error: 'Bluetooth connect command returned no status.' };
  }
  if (!data.ok || !data.connected) {
    return {
      confirmed: false,
      code: data.code || 'DEVICE_UNREACHABLE',
      error:
        data.error ||
        `Windows attempted to connect to "${data.device?.name || target}", but the device did not come online. Ensure it is powered on, in range, and not connected elsewhere.`,
      data: {
        device: data.device || null,
        method: data.method || null,
        radioTurnedOn: Boolean(data.radioTurnedOn)
      }
    };
  }
  return {
    confirmed: true,
    summary: `Connected to Bluetooth device "${data.device.name}" (${data.device.address}).`,
    data: {
      device: data.device,
      method: data.method,
      radioTurnedOn: Boolean(data.radioTurnedOn),
      gattServicesCount: data.gattServicesCount || 0
    }
  };
}

async function disconnectBluetoothDevice(args = {}) {
  const target = String(args.device || '').trim();
  if (!target) {
    return { confirmed: false, error: 'Bluetooth device name, address, or ID is required.' };
  }
  const script = `
${WINRT_BT_PREAMBLE}
${BT_AUDIO_KS_CSHARP}

$target = $env:RULAX_BT_TARGET
$dev = Resolve-TargetBluetooth $target $false
if (-not $dev) {
  [PSCustomObject]@{ ok = $false; code = 'DEVICE_NOT_FOUND'; error = "No paired Bluetooth device matching '$target' was found." } | ConvertTo-Json -Compress
  exit 0
}
if (-not $dev.isConnected) {
  [PSCustomObject]@{ ok = $true; disconnected = $true; alreadyDisconnected = $true; device = $dev } | ConvertTo-Json -Depth 4 -Compress
  exit 0
}

$audioTriggers = [RulaxBtAudioControl]::TriggerAudioDevice($dev.name, $dev.address, $false)

$finalDev = $dev
for ($i = 0; $i -lt 6; $i++) {
  Start-Sleep -Milliseconds 500
  $refreshed = Resolve-TargetBluetooth $dev.id $false
  if ($refreshed) {
    $finalDev = $refreshed
    if (-not $finalDev.isConnected) { break }
  }
}

[PSCustomObject]@{
  ok = (-not [bool]$finalDev.isConnected)
  disconnected = (-not [bool]$finalDev.isConnected)
  alreadyDisconnected = $false
  audioTriggers = $audioTriggers
  device = $finalDev
} | ConvertTo-Json -Depth 5 -Compress
`;
  const raw = await runPowerShell(script, { RULAX_BT_TARGET: target }, 20000);
  const data = parseJsonOutput(raw);
  if (!data) {
    return { confirmed: false, error: 'Bluetooth disconnect command returned no status.' };
  }
  if (!data.ok || !data.disconnected) {
    return {
      confirmed: false,
      code: data.code || 'DISCONNECT_FAILED',
      error:
        data.error ||
        `Could not verify disconnection of "${data.device?.name || target}" (it may be held open by another active audio/HID driver).`
    };
  }
  return {
    confirmed: true,
    summary: data.alreadyDisconnected
      ? `Bluetooth device "${data.device.name}" is already disconnected.`
      : `Disconnected Bluetooth device "${data.device.name}".`,
    data: {
      device: data.device,
      alreadyDisconnected: Boolean(data.alreadyDisconnected)
    }
  };
}

async function pairBluetoothDevice(args = {}) {
  const target = String(args.device || '').trim();
  if (!target) {
    return { confirmed: false, error: 'Bluetooth device name, address, or ID is required.' };
  }
  const script = `
${WINRT_BT_PREAMBLE}
$target = $env:RULAX_BT_TARGET
$radio = Get-BluetoothRadio
if (-not $radio) {
  [PSCustomObject]@{ ok = $false; code = 'NO_BLUETOOTH_ADAPTER'; error = 'No Bluetooth adapter was found on this Windows computer.' } | ConvertTo-Json -Compress
  exit 0
}
if ($radio.State -ne [Windows.Devices.Radios.RadioState]::On) {
  [PSCustomObject]@{ ok = $false; code = 'BLUETOOTH_OFF'; error = 'Windows Bluetooth radio is turned off. Turn Bluetooth on before pairing.' } | ConvertTo-Json -Compress
  exit 0
}

$dev = Resolve-TargetBluetooth $target $true
if (-not $dev) {
  [PSCustomObject]@{ ok = $false; code = 'DEVICE_NOT_FOUND'; error = "No nearby Bluetooth device matching '$target' was found. Put the device in pairing mode and try again." } | ConvertTo-Json -Compress
  exit 0
}
if ($dev.isPaired) {
  [PSCustomObject]@{ ok = $true; alreadyPaired = $true; status = 'AlreadyPaired'; device = $dev } | ConvertTo-Json -Depth 4 -Compress
  exit 0
}

$devInfo = Await-WinRt ([Windows.Devices.Enumeration.DeviceInformation]::CreateFromIdAsync($dev.id)) ([Windows.Devices.Enumeration.DeviceInformation])
$pairRes = Await-WinRt ($devInfo.Pairing.PairAsync()) ([Windows.Devices.Enumeration.DevicePairingResult])
$pairedOk = ($pairRes.Status -eq [Windows.Devices.Enumeration.DevicePairingResultStatus]::Paired -or $pairRes.Status -eq [Windows.Devices.Enumeration.DevicePairingResultStatus]::AlreadyPaired)
$refreshed = Resolve-TargetBluetooth $dev.id $false

[PSCustomObject]@{
  ok = $pairedOk
  alreadyPaired = ($pairRes.Status -eq [Windows.Devices.Enumeration.DevicePairingResultStatus]::AlreadyPaired)
  status = [string]$pairRes.Status
  device = if ($refreshed) { $refreshed } else { $dev }
} | ConvertTo-Json -Depth 5 -Compress
`;
  const raw = await runPowerShell(script, { RULAX_BT_TARGET: target }, 35000);
  const data = parseJsonOutput(raw);
  if (!data || !data.ok) {
    return {
      confirmed: false,
      code: data?.code || 'PAIRING_FAILED',
      error: data?.error || `Windows Bluetooth pairing did not succeed (status: ${data?.status || 'Unknown'}).`
    };
  }
  return {
    confirmed: true,
    summary: data.alreadyPaired
      ? `Bluetooth device "${data.device.name}" is already paired.`
      : `Paired Bluetooth device "${data.device.name}" (${data.device.address}).`,
    data: {
      device: data.device,
      pairingStatus: data.status,
      alreadyPaired: Boolean(data.alreadyPaired)
    }
  };
}

async function unpairBluetoothDevice(args = {}) {
  const target = String(args.device || '').trim();
  if (!target) {
    return { confirmed: false, error: 'Bluetooth device name, address, or ID is required.' };
  }
  const script = `
${WINRT_BT_PREAMBLE}
$target = $env:RULAX_BT_TARGET
$dev = Resolve-TargetBluetooth $target $false
if (-not $dev) {
  [PSCustomObject]@{ ok = $false; code = 'DEVICE_NOT_FOUND'; error = "No paired Bluetooth device matching '$target' was found." } | ConvertTo-Json -Compress
  exit 0
}
$devInfo = Await-WinRt ([Windows.Devices.Enumeration.DeviceInformation]::CreateFromIdAsync($dev.id)) ([Windows.Devices.Enumeration.DeviceInformation])
$unpairRes = Await-WinRt ($devInfo.Pairing.UnpairAsync()) ([Windows.Devices.Enumeration.DeviceUnpairingResult])
$ok = ($unpairRes.Status -eq [Windows.Devices.Enumeration.DeviceUnpairingResultStatus]::Unpaired -or $unpairRes.Status -eq [Windows.Devices.Enumeration.DeviceUnpairingResultStatus]::AlreadyUnpaired)
[PSCustomObject]@{
  ok = $ok
  status = [string]$unpairRes.Status
  device = $dev
} | ConvertTo-Json -Depth 5 -Compress
`;
  const raw = await runPowerShell(script, { RULAX_BT_TARGET: target }, 20000);
  const data = parseJsonOutput(raw);
  if (!data || !data.ok) {
    return {
      confirmed: false,
      code: data?.code || 'UNPAIR_FAILED',
      error: data?.error || `Could not unpair Bluetooth device (status: ${data?.status || 'Unknown'}).`
    };
  }
  return {
    confirmed: true,
    summary: `Unpaired Bluetooth device "${data.device.name}".`,
    data: {
      device: data.device,
      unpairingStatus: data.status
    }
  };
}

module.exports = {
  getBluetoothStatus,
  setBluetoothPower,
  scanBluetoothDevices,
  connectBluetoothDevice,
  disconnectBluetoothDevice,
  pairBluetoothDevice,
  unpairBluetoothDevice
};
