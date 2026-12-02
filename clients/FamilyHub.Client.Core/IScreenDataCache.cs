namespace FamilyHub.Client.Core;

public interface IScreenDataCache
{
    long Revision { get; }
    string? Key(HttpMethod method, string path, object? body);
    bool TryRead<T>(string key, out T value, bool allowStale = false);
    void Store<T>(string key, T value, long revision);
    void Written(HttpMethod method, string path, object? body);
}
