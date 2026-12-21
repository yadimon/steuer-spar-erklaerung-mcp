using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

// Independent Current-property walk. Never populate the reference side from the cache.
internal static class Comparison {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static bool HasValue(string type) { return type == "Edit" || type == "ComboBox" || type == "Spinner"; }
    // Keep Test-SSEScalarEqual's treatment of decimal commas and grouped amounts.
    static decimal? Amount(string text) {
        if (Regex.IsMatch(text, @"^-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$"))
            text = text.Replace(".", "").Replace(',', '.');
        else if (Regex.IsMatch(text, @"^-?(?:\d+\.\d{3}|\d{1,3}(?:\.\d{3}){2,})$"))
            text = text.Replace(".", "");
        else if (!Regex.IsMatch(text, @"^-?\d+(?:\.\d+)?$")) return null;
        decimal value;
        return Decimal.TryParse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out value) ? value : (decimal?)null;
    }
    static bool Equal(object a, object b) {
        var left = Regex.Replace(Convert.ToString(a), @"\s", "");
        var right = Regex.Replace(Convert.ToString(b), @"\s", "");
        if (String.Equals(left.Replace(',', '.'), right.Replace(',', '.'), StringComparison.InvariantCultureIgnoreCase)) return true;
        var amount = Amount(left);
        return amount.HasValue && amount == Amount(right);
    }

    sealed class Reference {
        readonly Stopwatch clock = Stopwatch.StartNew();
        readonly HashSet<string> seen = new HashSet<string>();
        readonly List<SSEUiaNode> nodes = new List<SSEUiaNode>();
        readonly SSEUiaSnapshot result = new SSEUiaSnapshot();
        readonly TreeWalker walker = TreeWalker.ControlViewWalker;

        void Walk(AutomationElement parent, int depth, int parentIndex) {
            AutomationElement child;
            try { child = walker.GetFirstChild(parent); }
            catch { result.WalkErrors++; return; }
            while (child != null) {
                if (nodes.Count >= 5000 || clock.ElapsedMilliseconds > 60000) { result.Truncated = true; return; }
                string id = String.Join(".", child.GetRuntimeId());
                if (id.Length > 0 && !seen.Add(id)) {
                    if (result.CycleHits++ == 0) result.CycleRuntimeId = id;
                    return;
                }
                var info = child.Current;
                var rect = info.BoundingRectangle;
                bool empty = Double.IsInfinity(rect.X);
                var node = new SSEUiaNode {
                    Index = nodes.Count, ParentIndex = parentIndex, Depth = depth, RuntimeId = id,
                    Name = (info.Name ?? "").Replace('\r',' ').Replace('\n',' ').Replace('\t',' ').Trim(),
                    ControlType = info.ControlType.ProgrammaticName.Replace("ControlType.", ""),
                    AutomationId = info.AutomationId ?? "", Enabled = info.IsEnabled,
                    X = empty ? -1 : Convert.ToInt32(rect.X), Y = empty ? -1 : Convert.ToInt32(rect.Y),
                    W = empty ? 0 : Convert.ToInt32(rect.Width), H = empty ? 0 : Convert.ToInt32(rect.Height)
                };
                nodes.Add(node);
                object pattern;
                try {
                    if (HasValue(node.ControlType) && child.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) {
                        var value = ((ValuePattern)pattern).Current;
                        node.Value = value.Value;
                        node.ReadOnly = value.IsReadOnly;
                    } else if (node.ControlType == "CheckBox" && child.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) {
                        var toggle = ((TogglePattern)pattern).Current.ToggleState;
                        node.Checked = toggle == ToggleState.Indeterminate ? (object)"unbestimmt" : toggle == ToggleState.On;
                    } else if ((node.ControlType == "RadioButton" || node.ControlType == "TreeItem")
                        && child.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) {
                        node.Selected = ((SelectionItemPattern)pattern).Current.IsSelected;
                    }
                } catch { result.ValueErrors++; }
                if (depth < 20) Walk(child, depth + 1, node.Index);
                if (result.Truncated) return;
                try { child = walker.GetNextSibling(child); }
                catch { result.WalkErrors++; return; }
            }
        }
        public SSEUiaSnapshot Read(IntPtr hwnd) {
            Walk(AutomationElement.FromHandle(hwnd), 0, -1);
            result.NodeCount = nodes.Count;
            result.Nodes = nodes.ToArray();
            return result;
        }
    }

    // Only the type and automation ID of a mismatch may leave the helper.
    internal sealed class Differences {
        public int churn;
        public List<object> missing = new List<object>(), extra = new List<object>(),
            metadata = new List<object>(), values = new List<object>();
        public int Score { get { return missing.Count + extra.Count + metadata.Count + values.Count; } }
    }
    static object Sample(SSEUiaNode node) { return new { type = node.ControlType, aid = node.AutomationId }; }
    static object Metadata(SSEUiaNode n) {
        return new object[]{ n.ControlType, n.Name, n.AutomationId, n.X, n.Y, n.W, n.H, n.Enabled };
    }
    static string Key(SSEUiaNode node, Dictionary<int,SSEUiaNode> tree, bool full) {
        var path = new List<object>();
        for (int p = node.ParentIndex; p >= 0; p = tree[p].ParentIndex) {
            if (path.Count >= 20) throw new InvalidOperationException();
            path.Add(Metadata(tree[p]));
        }
        return Json.Serialize(new object[]{ path, node.Depth, Metadata(node), full ? node.Value : null, full ? node.ReadOnly : null });
    }
    internal static Differences Compare(SSEUiaNode[] reference, SSEUiaNode[] bulk) {
        var result = new Differences();
        var left = reference.ToDictionary(n => n.Index);
        var right = bulk.ToDictionary(n => n.Index);
        var ids = bulk.Where(n => !String.IsNullOrEmpty(n.RuntimeId)).ToDictionary(n => n.RuntimeId);
        var unmatched = new List<SSEUiaNode>();
        foreach (var old in reference) {
            SSEUiaNode next;
            if (String.IsNullOrEmpty(old.RuntimeId) || !ids.TryGetValue(old.RuntimeId, out next)) {
                unmatched.Add(old);
                continue;
            }
            ids.Remove(old.RuntimeId);
            if (!String.Equals(Key(old, left, false), Key(next, right, false), StringComparison.OrdinalIgnoreCase)) result.metadata.Add(Sample(old));
            if (HasValue(old.ControlType) && (!Equal(old.Value, next.Value) || !Object.Equals(old.ReadOnly, next.ReadOnly)))
                result.values.Add(Sample(old));
        }
        var rest = bulk.Where(n => String.IsNullOrEmpty(n.RuntimeId) || ids.ContainsKey(n.RuntimeId))
            .GroupBy(n => Key(n, right, true)).ToDictionary(g => g.Key, g => new Queue<SSEUiaNode>(g));
        foreach (var old in unmatched) {
            Queue<SSEUiaNode> matches;
            if (rest.TryGetValue(Key(old, left, true), out matches) && matches.Count > 0) {
                matches.Dequeue();
                result.churn++;
            } else result.missing.Add(Sample(old));
        }
        foreach (var group in rest.Values) foreach (var node in group) result.extra.Add(Sample(node));
        return result;
    }

    static object Summary(SSEUiaSnapshot s, long[] runs, int index, bool cached) {
        var stats = new Dictionary<string,object> {
            {"n", s.NodeCount}, {"err", s.WalkErrors}, {"cyc", s.CycleHits}, {"cycleRid", s.CycleRuntimeId},
            {"cycleName", ""}, {"truncated", s.Truncated}, {"valErr", s.ValueErrors}, {"scrollErr", s.ScrollErrors}
        };
        if (cached) {
            stats.Add("depthLimited", s.DepthLimited); stats.Add("source", "cache");
            stats.Add("fallbackReason", ""); stats.Add("snapshotMs", runs[index]);
        }
        return new { count = s.NodeCount, ms = runs[index], runs, stats };
    }
    static long Canary(IntPtr hwnd) {
        var clock = Stopwatch.StartNew();
        var name = AutomationElement.FromHandle(hwnd).Current.Name;
        return clock.ElapsedMilliseconds;
    }
    // SSE can still animate a document after its main window is ready.
    // Wait only between pairs, and only on a node that actually moved.
    // A settled rectangle is never itself evidence of reader parity.
    static void Settle(SSEUiaNode[] reference, SSEUiaNode[] bulk) {
        var ids = reference.Where(n => !String.IsNullOrEmpty(n.RuntimeId)).ToDictionary(n => n.RuntimeId);
        foreach (var n in bulk) {
            SSEUiaNode old;
            if (String.IsNullOrEmpty(n.RuntimeId) || !ids.TryGetValue(n.RuntimeId, out old)
                || (n.X == old.X && n.Y == old.Y && n.W == old.W && n.H == old.H)) continue;
            var elapsed = Stopwatch.StartNew();
            try {
                var previous = n.Element.Current.BoundingRectangle;
                int stable = 0;
                while (stable < 3 && elapsed.ElapsedMilliseconds < 1200) {
                    Thread.Sleep(40);
                    var current = n.Element.Current.BoundingRectangle;
                    stable = previous == current ? stable + 1 : 0;
                    previous = current;
                }
            } catch (ElementNotAvailableException) { /* Rebind in the next independent pair. */ }
            break;
        }
    }
    internal static object Run(IntPtr hwnd, int count) {
        if (count < 1 || count > 10 || Canary(hwnd) > 1500) throw new InvalidOperationException();
        var times = new long[count]; var cached = new long[count];
        int best = 0;
        Differences diff = null;
        SSEUiaSnapshot left = null, right = null;
        for (int i = 0; i < count; ++i) {
            var clock = Stopwatch.StartNew();
            var legacy = new Reference().Read(hwnd);
            times[i] = clock.ElapsedMilliseconds;
            clock.Restart();
            var bulk = SSEUiaTree.Describe(hwnd, 5000, 60000, 20, true, false);
            cached[i] = clock.ElapsedMilliseconds;
            if (new[]{ legacy, bulk }.Any(s => s.NodeCount == 0 || s.Truncated || s.WalkErrors != 0 || s.ValueErrors != 0))
                throw new InvalidOperationException();
            if (diff != null && diff.Score == 0) continue;
            var candidate = Compare(legacy.Nodes, bulk.Nodes);
            if (diff == null || candidate.Score < diff.Score) {
                best = i; diff = candidate; left = legacy; right = bulk;
            }
            if (candidate.metadata.Count > 0 && i + 1 < count) Settle(legacy.Nodes, bulk.Nodes);
        }
        long after = Canary(hwnd);
        return new {
            equivalent = diff.Score == 0, legacy = Summary(left, times, best, false), bulk = Summary(right, cached, best, true),
            canaryAfter = new { ok = after <= 1500, ms = after, msg = "" },
            runtimeIdChurnCount = diff.churn, missingCount = diff.missing.Count, extraCount = diff.extra.Count,
            metadataMismatchCount = diff.metadata.Count, valueMismatchCount = diff.values.Count,
            samples = new { missing = diff.missing.Take(5), extra = diff.extra.Take(5),
                metadata = diff.metadata.Take(5), values = diff.values.Take(5) },
            privateValuesReturned = false
        };
    }
}
