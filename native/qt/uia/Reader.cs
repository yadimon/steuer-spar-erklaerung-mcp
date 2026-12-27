using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Automation;

// Short-lived, read-only host. Native UIA providers may stall or crash, so
// neither the API process nor the product hosts the client-side COM calls.
internal static class Reader {
    const string FolderTitle = "Ausgabe-Verzeichnis wählen";
    const string Controller = @"Local\SteuerSparErklaerungApi.SseWorkerController";

    // The broker has already released its window-context lease. Acquire our
    // own on this thread, and publish nothing until release is confirmed.
    internal static string WithController(string name, Action read) {
        var lease = SSEWorkerControllerLease.Acquire(name);
        string failure = lease.Reason;
        try {
            if (lease.Status == "acquired") read();
        } catch { failure = "read-failed"; }
        finally {
            // An abandoned mutex also belongs to this thread, but never
            // permits UIA access.
            failure = SSEWorkerControllerLease.ReleaseAndClose(lease) ?? failure;
        }
        return failure;
    }

    static string Title(IntPtr window) {
        var title = new StringBuilder(4096);
        SW.GetWindowTextW(window, title, title.Capacity);
        return title.ToString();
    }
    static string Class(IntPtr window, uint pid) {
        var name = new StringBuilder(256);
        uint owner;
        if (!SW.IsWindowVisible(window) || SW.GetWindowThreadProcessId(window, out owner) == 0 || owner != pid
            || SW.GetClassNameW(window, name, name.Capacity) == 0 || SW.IsHungAppWindow(window))
            throw new InvalidOperationException();
        return name.ToString();
    }
    static void Check(Process process, IntPtr main, IntPtr folder) {
        uint pid = (uint)process.Id;
        if (process.HasExited || !String.Equals(process.ProcessName, "SSE", StringComparison.OrdinalIgnoreCase)
            || !Regex.IsMatch(Class(main, pid), @"^Qt\d+QWindow(Icon)?$"))
            throw new InvalidOperationException();
        if (folder != IntPtr.Zero && (Class(folder, pid) != "#32770" || Title(folder) != FolderTitle
            || SW.GetWindow(folder, 4) != main || !SW.IsWindowEnabled(folder))) throw new InvalidOperationException();
    }

    static string Clean(string text) { return Regex.Replace(text, @"\s+", " ").Trim(); }
    static string Sorted(IEnumerable<string> names) {
        return String.Join("|", names.OrderBy(s => s, StringComparer.CurrentCultureIgnoreCase));
    }
    internal static object Folder(IntPtr window, string[] allowed) {
        var tree = SSEUiaTree.Describe(window, 1200, 12000, 16, false, false);
        if (tree.Truncated || tree.DepthLimited || tree.WalkErrors != 0 || tree.CycleHits != 0) throw new InvalidOperationException();
        var canonical = allowed.ToDictionary(s => s, StringComparer.OrdinalIgnoreCase);
        var actions = tree.Nodes.Where(n => (n.ControlType == "Button" || n.ControlType == "Pane") && n.Name.Length > 0);
        var buttons = actions.Where(n => canonical.ContainsKey(n.Name)).Select(n => new {
            name = canonical[n.Name], enabled = n.Enabled, rid = n.RuntimeId, type = n.ControlType, source = "uia", path = (string)null
        }).ToArray();
        if (buttons.Length == 0) throw new InvalidOperationException();
        var other = actions.Select(n => Clean(n.Name)).Where(s => s.Length > 0 && !canonical.ContainsKey(s)).Distinct();
        var texts = tree.Nodes.Where(n => n.ControlType == "Text" || n.ControlType == "TreeItem")
            .Select(n => Clean(n.Name)).Where(s => s.Length > 0).Distinct().ToArray();
        var body = String.Join("\0", FolderTitle, Sorted(buttons.Select(b => b.name + (b.enabled ? "=1" : "=0"))),
            Sorted(other), Sorted(texts));
        using (var hash = SHA256.Create()) {
            var fingerprint = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(body))).Replace("-", "");
            return new { buttons, texts, fingerprint };
        }
    }

    // Match the proxy-free Framework view of Get-UiSnapshot. If the
    // runtime lacks this switch never publish a different tree.
    internal static void SelectProxyFreeView() {
        var manager = typeof(AutomationElement).Assembly.GetType("MS.Internal.Automation.ProxyManager", true);
        manager.GetMethod("DisableDefaultProxies", BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public)
            .Invoke(null, null);
    }
    internal static void CheckProxyFreeView() {
        if (AppDomain.CurrentDomain.GetAssemblies().Any(a => String.Equals(a.GetName().Name,
            "UIAutomationClientsideProviders", StringComparison.OrdinalIgnoreCase))) throw new InvalidOperationException();
    }

    [MTAThread]
    static int Main(string[] args) {
        try {
            if (args.Length != 6) return 2;
            var main = new IntPtr(Int64.Parse(args[1]));
            var folder = new IntPtr(Int64.Parse(args[2]));
            int count = Int32.Parse(args[3]);
            if (main == IntPtr.Zero || (folder == IntPtr.Zero) != (count > 0)) return 2;
            using (var process = Process.GetProcessById(Int32.Parse(args[0]))) {
                var handle = process.Handle;
                if (process.StartTime.ToFileTimeUtc() != Int64.Parse(args[5])) return 2;
                object result = null;
                string failure = WithController(Controller, () => {
                    Check(process, main, folder);
                    SelectProxyFreeView();
                    SW.EnterPhysicalDpiContext();
                    result = folder == IntPtr.Zero ? Comparison.Run(main, count) : Folder(folder, args[4].Split('|'));
                    CheckProxyFreeView();
                    Check(process, main, folder);
                });
                if (failure == "read-failed") return 1;
                if (failure != null) result = new { controllerError = failure };
                var json = new JavaScriptSerializer { MaxJsonLength = 1024 * 1024 };
                var output = json.Serialize(new { pid = process.Id, hwnd = main.ToInt64(), folder = folder.ToInt64(), result });
                Console.OutputEncoding = new UTF8Encoding(false);
                Console.Write(output);
                return 0;
            }
        } catch { return 1; }
    }
}
