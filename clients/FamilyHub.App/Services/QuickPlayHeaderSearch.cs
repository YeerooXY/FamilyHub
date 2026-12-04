using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.Components;

namespace FamilyHub.App.Services;

internal sealed class QuickPlayHeaderSearch
{
    // The header and Quick play are siblings. Keep their temporary search state with the music session.
    private static readonly ConditionalWeakTable<MusicSession, QuickPlayHeaderSearch> Sessions = new();
    public static QuickPlayHeaderSearch For(MusicSession session) => Sessions.GetValue(session, _ => new());

    public event Action? Changed;
    public string Query { get; set; } = "";
    public EventCallback<ChangeEventArgs> Input { get; private set; }
    public EventCallback Cancel { get; private set; }
    private object? owner;
    public bool Active => owner is not null;

    public void Open(object source, EventCallback<ChangeEventArgs> input, EventCallback cancel)
    {
        (owner, Query, Input, Cancel) = (source, "", input, cancel);
        Changed?.Invoke();
    }

    public void Reset(object source)
    {
        if (!ReferenceEquals(owner, source) || Query.Length == 0) return;
        Query = "";
        Changed?.Invoke();
    }

    public void Close(object source)
    {
        if (!ReferenceEquals(owner, source)) return;
        owner = null;
        Query = "";
        Input = default;
        Cancel = default;
        Changed?.Invoke();
    }
}
