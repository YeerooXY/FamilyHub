namespace FamilyHub.Client.Core;

/// <summary>Opens, reads and replaces files that something else may hold: on Windows a virus scanner or the search index opens a file
/// right after it was written, and for some milliseconds a read or a move is refused.</summary>
public static class HeldFile
{
    public static string ReadAllText(string path) => Again(() => File.ReadAllText(path));

    public static void Replace(string temporary, string target) => Again(() => { File.Move(temporary, target, true); return true; });

    // Six tries within about 150 ms, short enough for the thread that draws the screen.
    internal static T Again<T>(Func<T> access)
    {
        for (var pause = 5; ; pause *= 2)
        {
            try { return access(); }
            catch (Exception error) when (pause < 160 && error is IOException and not (FileNotFoundException or DirectoryNotFoundException) or UnauthorizedAccessException) { Thread.Sleep(pause); }
        }
    }
}
