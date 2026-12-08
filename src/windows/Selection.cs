using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

internal static class Selection
{
    private const int MaxText = 16000;
    private const uint UnicodeText = 13;
    private const uint KeyUp = 2;
    private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();
    private static readonly HashSet<string> Readers = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "msedge", "chrome", "firefox", "brave", "opera", "vivaldi", "Acrobat", "AcroRd32", "SumatraPDF", "FoxitPDFReader"
    };
    private static volatile bool stopping;

    [STAThread]
    private static void Main(string[] args)
    {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); }
        catch (EntryPointNotFoundException) { }
        Console.OutputEncoding = new UTF8Encoding(false);
        uint ownProcess = 0;
        if (args.Length > 0) UInt32.TryParse(args[0], out ownProcess);
        var stop = new Thread(() => {
            try { Console.OpenStandardInput().ReadByte(); }
            catch (System.IO.IOException) { }
            finally { stopping = true; }
        });
        stop.IsBackground = true;
        stop.Start();
        WatchSelection(ownProcess);
    }

    private static Result ReadSelection(IntPtr foreground, uint ownProcess, bool allowCopy, Point end)
    {
        if (foreground == IntPtr.Zero || GetForegroundWindow() != foreground) return new Result { status = "none" };
        uint foregroundProcess;
        GetWindowThreadProcessId(foreground, out foregroundProcess);
        if (foregroundProcess == ownProcess) return new Result { status = "app" };
        var result = ReadAccessibleSelection(foreground, end);
        if (GetForegroundWindow() != foreground) return new Result { status = "none" };
        return result.status == "none" && allowCopy ? CopySelection(foreground) : result;
    }

    private static void Emit(Result result)
    {
        Console.WriteLine(Serializer.Serialize(result));
        Console.Out.Flush();
    }

    private static void WatchSelection(uint ownProcess)
    {
        bool down = GetAsyncKeyState(1) < 0;
        bool dragged = false, doubleClick = false, textCursor = false;
        var timer = Stopwatch.StartNew();
        long lastDown = -10000;
        Point start = new Point();
        IntPtr target = IntPtr.Zero;
        IntPtr ibeam = LoadCursor(IntPtr.Zero, new IntPtr(32513));
        while (!stopping)
        {
            Thread.Sleep(12);
            bool pressed = GetAsyncKeyState(1) < 0;
            if (!pressed && !down) continue;

            Point cursor;
            if (!GetCursorPos(out cursor)) continue;
            if (pressed && !down)
            {
                IntPtr foreground = GetForegroundWindow();
                long now = timer.ElapsedMilliseconds;
                doubleClick = foreground == target && !Moved(start, cursor) && now - lastDown <= GetDoubleClickTime();
                target = foreground;
                start = cursor;
                dragged = false;
                textCursor = IsTextCursor(ibeam);
                lastDown = now;
                IntPtr hit = GetAncestor(WindowFromPoint(cursor), 2);
                Emit(new Result { status = "press", x = cursor.x, y = cursor.y, window = hit.ToInt64().ToString() });
            }
            else if (pressed)
            {
                dragged = dragged || Moved(start, cursor);
                textCursor = textCursor || IsTextCursor(ibeam);
            }
            down = pressed;
            if (pressed || (!doubleClick && !dragged && !Moved(start, cursor))) continue;

            // Let the reader commit its selection after mouse-up.
            Thread.Sleep(65);
            if (stopping || GetAsyncKeyState(1) < 0) continue;
            var result = ReadSelection(target, ownProcess, textCursor || IsTextCursor(ibeam) || (dragged && IsReadingApp(target)), cursor);
            if (result.status == "ok")
            {
                result.x = cursor.x;
                result.y = cursor.y;
                Emit(result);
            }
        }
    }

    private static bool Moved(Point a, Point b) { return Math.Abs(a.x - b.x) > 4 || Math.Abs(a.y - b.y) > 4; }

    private static bool IsTextCursor(IntPtr ibeam)
    {
        var info = new CursorInfo { size = Marshal.SizeOf(typeof(CursorInfo)) };
        return ibeam != IntPtr.Zero && GetCursorInfo(ref info) && info.cursor == ibeam;
    }

    private static bool IsReadingApp(IntPtr target)
    {
        uint processId;
        GetWindowThreadProcessId(target, out processId);
        if (processId == 0) return false;
        try
        {
            using (var process = Process.GetProcessById((int)processId)) return Readers.Contains(process.ProcessName);
        }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    private static Result ReadAccessibleSelection(IntPtr foreground, Point end)
    {
        try
        {
            var focused = AutomationElement.FocusedElement;
            if (focused != null && focused.Current.IsPassword) return new Result { status = "protected" };
            var element = AutomationElement.FromPoint(new System.Windows.Point(end.x, end.y));
            for (int depth = 0; element != null && depth < 12; depth++)
            {
                var nativeWindow = new IntPtr(element.Current.NativeWindowHandle);
                if (nativeWindow != IntPtr.Zero && GetAncestor(nativeWindow, 2) != foreground) break;
                if (element.Current.IsPassword) return new Result { status = "protected" };
                object pattern;
                if (element.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
                {
                    var text = new StringBuilder();
                    var result = new Result { status = "ok" };
                    bool hasBounds = false, nearRelease = false;
                    foreach (var range in ((TextPattern)pattern).GetSelection())
                    {
                        string part = range.GetText(MaxText + 1).Trim();
                        if (part.Length == 0) continue;
                        if (text.Length > 0) text.AppendLine();
                        text.Append(part);
                        if (text.Length > MaxText) return new Result { status = "too-long" };
                        foreach (var rect in range.GetBoundingRectangles())
                        {
                            if (rect.IsEmpty || rect.Width <= 0 || rect.Height <= 0) continue;
                            hasBounds = true;
                            if (end.x >= rect.Left - 34 && end.x <= rect.Right + 34 && end.y >= rect.Top - 34 && end.y <= rect.Bottom + 34)
                                nearRelease = true;
                        }
                    }
                    if (text.Length > 0 && (!hasBounds || nearRelease))
                    {
                        result.text = text.ToString();
                        return result;
                    }
                }
                element = TreeWalker.RawViewWalker.GetParent(element);
            }
        }
        catch (ElementNotAvailableException) { }
        catch (InvalidOperationException) { }
        catch (COMException) { }
        catch (ArgumentException) { }
        return new Result { status = "none" };
    }

    private static Result CopySelection(IntPtr foreground)
    {
        for (int i = 0; ModifiersDown(); i++)
        {
            if (i >= 125 || GetForegroundWindow() != foreground) return new Result { status = "none" };
            Thread.Sleep(8);
        }
        uint foregroundPid;
        GetWindowThreadProcessId(foreground, out foregroundPid);
        var backup = new Dictionary<uint, IntPtr>();
        var window = new NativeWindow();
        window.CreateHandle(new CreateParams());
        try
        {
            if (!OpenClipboardForBackup(window.Handle, foreground)) return new Result { status = "clipboard" };
            uint sequence;
            try
            {
                for (uint format = EnumClipboardFormats(0); format != 0; format = EnumClipboardFormats(format))
                {
                    // Private handles and owner-drawn formats require their original owner.
                    if (format == 0x80 || (format >= 0x200 && format <= 0x3ff)) return new Result { status = "clipboard" };
                    IntPtr data = GetClipboardData(format);
                    IntPtr copy = data == IntPtr.Zero ? IntPtr.Zero : OleDuplicateData(data, (ushort)format, 2);
                    if (copy == IntPtr.Zero) return new Result { status = "clipboard" };
                    backup.Add(format, copy);
                }
                sequence = GetClipboardSequenceNumber();
            }
            finally { CloseClipboard(); }

            if (stopping || GetForegroundWindow() != foreground || GetClipboardSequenceNumber() != sequence) return new Result { status = "none" };
            var keys = new[] { Key(0x11, 0), Key(0x43, 0), Key(0x43, KeyUp), Key(0x11, KeyUp) };
            if (SendInput((uint)keys.Length, keys, Marshal.SizeOf(typeof(Input))) != keys.Length) return new Result { status = "none" };

            var time = Stopwatch.StartNew();
            while (time.ElapsedMilliseconds < 520)
            {
                Thread.Sleep(12);
                if (GetClipboardSequenceNumber() == sequence || !OpenClipboard(window.Handle)) continue;
                try
                {
                    IntPtr owner = GetClipboardOwner();
                    uint ownerPid;
                    GetWindowThreadProcessId(owner, out ownerPid);
                    if (ownerPid != foregroundPid) return new Result { status = "none" };
                    string text = ReadClipboardText();
                    if (!RestoreClipboard(backup)) return new Result { status = "clipboard" };
                    if (GetForegroundWindow() != foreground || String.IsNullOrWhiteSpace(text)) return new Result { status = "none" };
                    if (text.Trim().Length > MaxText) return new Result { status = "too-long" };
                    return new Result { status = "ok", text = text.Trim() };
                }
                finally { CloseClipboard(); }
            }
            return new Result { status = "none" };
        }
        finally
        {
            foreach (var entry in backup) Release(entry.Key, entry.Value);
            window.DestroyHandle();
        }
    }

    private static bool OpenClipboardForBackup(IntPtr window, IntPtr foreground)
    {
        // A reader or clipboard manager can briefly hold the clipboard after mouse-up.
        var elapsed = Stopwatch.StartNew();
        while (!stopping && GetForegroundWindow() == foreground && elapsed.ElapsedMilliseconds < 350)
        {
            if (OpenClipboard(window)) return true;
            Thread.Sleep(15);
        }
        return false;
    }

    private static string ReadClipboardText()
    {
        IntPtr data = GetClipboardData(UnicodeText);
        if (data == IntPtr.Zero) return null;
        IntPtr pointer = GlobalLock(data);
        if (pointer == IntPtr.Zero) return null;
        try
        {
            int count = (int)Math.Min(GlobalSize(data).ToUInt64() / 2, MaxText + 1UL);
            return Marshal.PtrToStringUni(pointer, count).Split('\0')[0];
        }
        finally { GlobalUnlock(data); }
    }

    private static bool RestoreClipboard(Dictionary<uint, IntPtr> backup)
    {
        if (!EmptyClipboard()) return false;
        var formats = new List<uint>(backup.Keys);
        foreach (uint format in formats)
        {
            if (SetClipboardData(format, backup[format]) != IntPtr.Zero) backup.Remove(format);
        }
        return backup.Count == 0;
    }

    private static void Release(uint format, IntPtr handle)
    {
        if (format == 2 || format == 9 || format == 0x82) DeleteObject(handle);
        else if (format == 14 || format == 0x8e) DeleteEnhMetaFile(handle);
        else
        {
            if (format == 3 || format == 0x83)
            {
                IntPtr pointer = GlobalLock(handle);
                if (pointer != IntPtr.Zero)
                {
                    DeleteMetaFile(Marshal.ReadIntPtr(pointer, IntPtr.Size == 8 ? 16 : 12));
                    GlobalUnlock(handle);
                }
            }
            GlobalFree(handle);
        }
    }

    private static bool ModifiersDown()
    {
        return GetAsyncKeyState(0x10) < 0 || GetAsyncKeyState(0x11) < 0 || GetAsyncKeyState(0x12) < 0 ||
               GetAsyncKeyState(0x5b) < 0 || GetAsyncKeyState(0x5c) < 0;
    }

    private static Input Key(ushort code, uint flags)
    {
        return new Input { type = 1, data = new InputData { keyboard = new KeyboardInput { code = code, flags = flags } } };
    }

    public sealed class Result { public string status; public string text; public int? x; public int? y; public string window; }
    [StructLayout(LayoutKind.Sequential)] private struct Point { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] private struct CursorInfo { public int size, flags; public IntPtr cursor; public Point point; }
    [StructLayout(LayoutKind.Sequential)] private struct Input { public uint type; public InputData data; }
    [StructLayout(LayoutKind.Explicit)] private struct InputData
    {
        [FieldOffset(0)] public KeyboardInput keyboard;
        [FieldOffset(0)] public MouseInput mouse;
    }
    [StructLayout(LayoutKind.Sequential)] private struct KeyboardInput { public ushort code, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] private struct MouseInput { public int x, y; public uint buttons, flags, time; public UIntPtr extra; }
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int code);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool GetCursorInfo(ref CursorInfo info);
    [DllImport("user32.dll")] private static extern IntPtr LoadCursor(IntPtr instance, IntPtr name);
    [DllImport("user32.dll")] private static extern uint GetDoubleClickTime();
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] input, int size);
    [DllImport("user32.dll")] private static extern bool OpenClipboard(IntPtr window);
    [DllImport("user32.dll")] private static extern bool CloseClipboard();
    [DllImport("user32.dll")] private static extern bool EmptyClipboard();
    [DllImport("user32.dll")] private static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] private static extern uint EnumClipboardFormats(uint format);
    [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll")] private static extern IntPtr SetClipboardData(uint format, IntPtr data);
    [DllImport("ole32.dll")] private static extern IntPtr OleDuplicateData(IntPtr data, ushort format, uint flags);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr data);
    [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr data);
    [DllImport("kernel32.dll")] private static extern UIntPtr GlobalSize(IntPtr data);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalFree(IntPtr data);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr data);
    [DllImport("gdi32.dll")] private static extern bool DeleteEnhMetaFile(IntPtr data);
    [DllImport("gdi32.dll")] private static extern bool DeleteMetaFile(IntPtr data);
}
