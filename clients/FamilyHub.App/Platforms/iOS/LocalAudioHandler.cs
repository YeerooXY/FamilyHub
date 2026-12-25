using System.Reflection;
using CommunityToolkit.Maui.Core;
using CommunityToolkit.Maui.Core.Handlers;
using CommunityToolkit.Maui.Core.Views;

namespace FamilyHub.App;

/// <summary>
/// Both playback decks without the toolkit's own lock screen code. That code tells the iPhone about its player's song at every
/// change of source, also when the old deck is emptied after a song change, so the lock screen went back to the last song with
/// no time (owner, 25 Dec 2026). NowPlayingControls is the only writer.
/// </summary>
internal sealed class LocalAudioHandler : MediaElementHandler
{
    protected override MauiMediaElement CreatePlatformView()
    {
        if (MauiContext is { } context && Dispatcher.GetForCurrentThread() is { } dispatcher)
            MediaManager ??= new QuietMediaManager(context, VirtualView, dispatcher);
        return base.CreatePlatformView();
    }

    private sealed class QuietMediaManager(IMauiContext context, IMediaElement media, IDispatcher dispatcher)
        : MediaManager(context, media, dispatcher)
    {
        // Toolkit 11 makes this object in every source update. Without it the toolkit's play, pause and speed updates skip the
        // lock screen; disposing it takes back its lock screen buttons, which would act on one deck behind the queue's back.
        private static readonly FieldInfo? Metadata = typeof(MediaManager).GetField("metaData", BindingFlags.Instance | BindingFlags.NonPublic);

        protected override ValueTask PlatformUpdateSource()
        {
            try { return base.PlatformUpdateSource(); }
            finally
            {
                if (Metadata?.GetValue(this) is IDisposable toolkit)
                {
                    Metadata.SetValue(this, null);
                    toolkit.Dispose();
                }
                NowPlayingControls.Republish();
            }
        }
    }
}
