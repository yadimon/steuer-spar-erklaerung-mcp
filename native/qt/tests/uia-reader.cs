using System;
using System.Linq;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;

internal static class ReaderTest {
    static SSEUiaNode Node(int i, int parent, string rid, string kind, string value = null) {
        return new SSEUiaNode { Index = i, ParentIndex = parent, Depth = parent < 0 ? 0 : 1,
            Name = "Private caption", RuntimeId = rid, ControlType = kind, AutomationId = "public-id",
            Value = value, Enabled = true };
    }
    static void Require(bool ok, string error) {
        if (!ok) throw new Exception(error);
    }
    static string ReadOnOtherThread(string name, Action read) {
        string status = null;
        var thread = new Thread(() => status = Reader.WithController(name, read));
        thread.Start();
        Require(thread.Join(5000), "Controller blocked a competing reader");
        return status;
    }
    static void CheckController() {
        string name = @"Local\SSE-UiaReaderTest-" + Guid.NewGuid().ToString("N");
        int reads = 0;
        Action read = () => reads++;
        using (var mutex = new Mutex(false, name)) {
            Require(mutex.WaitOne(0), "Cannot take test lease");
            try { Require(ReadOnOtherThread(name, read) == "session-controller-busy" && reads == 0, "Busy reader entered UIA"); }
            finally { mutex.ReleaseMutex(); }
            Require(Reader.WithController(name, () => {
                reads++;
                Require(ReadOnOtherThread(name, read) == "session-controller-busy", "Lease lost during a read");
            }) == null && reads == 1, "Reader did not hold the lease");
            Require(ReadOnOtherThread(name, read) == null && reads == 2, "Successful read leaked its lease");
            Require(Reader.WithController(name, () => { throw new Exception(); }) == "read-failed", "Read failure masked");
            Require(ReadOnOtherThread(name, read) == null && reads == 3, "Failed read leaked its lease");
            var owner = new Thread(() => mutex.WaitOne());
            owner.Start();
            Require(owner.Join(5000), "Test owner did not exit");
            Require(Reader.WithController(name, read) == "controller-lock-abandoned" && reads == 3, "Abandoned reader entered UIA");
            Require(ReadOnOtherThread(name, read) == null && reads == 4, "Abandoned lease was not released");
        }
    }
    [STAThread]
    static void Main() {
        CheckController();
        var root = Node(0, -1, "1", "Group");
        var edit = Node(1, 0, "2", "Edit", "1.234,00");
        var before = new[]{root, edit};
        var shift = new[]{ Node(9,-1,"1","Group"), Node(10,9,"2","Edit","1234") };
        Require(Comparison.Compare(before, shift).Score == 0, "Grouped amount or shifted lineage");
        shift[0].Name = "PRIVATE CAPTION";
        Require(Comparison.Compare(before, shift).metadata.Count == 1, "Parent text must retain its case in the child lineage");
        shift[0].Name = root.Name;
        shift[1].Name = "PRIVATE CAPTION";
        Require(Comparison.Compare(before, shift).Score == 0, "Leaf comparison should ignore case");
        shift[1].Name = edit.Name;
        shift[1].ParentIndex = -1;
        Require(Comparison.Compare(before, shift).metadata.Count == 1, "Parent removed at equal reported depth");
        shift[1].ParentIndex = 9;
        shift[0].Enabled = false;
        Require(Comparison.Compare(before, shift).metadata.Count == 2, "Ancestor enabled state lost");
        shift[0].Enabled = true;
        var churn = new[]{root, Node(1,0,"3","Edit","1.234,00")};
        var moved = Comparison.Compare(before, churn);
        Require(moved.Score == 0 && moved.churn == 1, "Runtime ID churn");
        shift[1].ReadOnly = true;
        Require(Comparison.Compare(before, shift).values.Count == 1, "Read-only state lost");
        shift[1].ReadOnly = null;
        shift[1].Value = "private value";
        var mismatch = Comparison.Compare(before, shift);
        Require(mismatch.values.Count == 1, "Value mismatch lost");
        Require(!new JavaScriptSerializer().Serialize(mismatch).Contains("private value"), "Value leak");
        shift[0].Name = "Changed";
        Require(Comparison.Compare(before, shift).metadata.Count == 2, "Changed ancestry lost");
        churn[1].Value = "changed";
        var changed = Comparison.Compare(before, churn);
        Require(changed.missing.Count == 1 && changed.extra.Count == 1, "False runtime ID match");
        Require(Comparison.Compare(before, new[]{ root, edit, Node(2,0,"4","Edit","1.234,00") }).extra.Count == 1, "Duplicate lost");
        using (var form = new Form { Text = "UIA view", ShowInTaskbar = false, Opacity = 0.01,
            StartPosition = FormStartPosition.Manual, Left = -20000, Top = -20000 }) {
            form.Controls.Add(new Button { Text = "OK" });
            form.Show();
            IntPtr hwnd = form.Handle;
            Exception error = null;
            var thread = new Thread(() => {
                try {
                    Reader.SelectProxyFreeView();
                    var snapshot = SSEUiaTree.Describe(hwnd, 400, 10000, 8, false, false);
                    Require(snapshot.WalkErrors == 0 && !snapshot.Nodes.Any(n => n.ControlType == "TitleBar"), "Unexpected proxy subtree");
                    Reader.CheckProxyFreeView();
                } catch (Exception e) { error = e; }
            });
            thread.Start();
            while (!thread.Join(10)) Application.DoEvents();
            if (error != null) throw error;
        }
    }
}
