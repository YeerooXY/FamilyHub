using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Looking back at a solved board: the order the shapes went down in, one shape at a time, for you and for every family member
// who solved the same board. The server sends the others only once you have solved it.
public partial class ShapesView
{
    private List<(ListenerProfile Profile, ShapesGame Game)> solves = [];
    private string shownProfile = "";
    // How many shapes of the shown board are down. A board in play always shows everything.
    private int step = int.MaxValue;

    private ListenerProfile Me => Session.Profiles.FirstOrDefault(profile => profile.Id == Session.User) ?? new() { Id = Session.User, Name = Session.ProfileName };

    private ShapesGame Shown => game.Solved && solves.FirstOrDefault(solve => solve.Profile.Id == shownProfile).Game is { } other ? other : game;

    // Your own finished board, with every shape down.
    private void ShowFinished()
    {
        solves = [];
        shownProfile = Session.User;
        step = game.Solved ? game.Steps.Count : int.MaxValue;
    }

    private void ShowSolve(string profile)
    {
        celebrate = false;
        shownProfile = profile;
        step = Shown.Steps.Count;
        announcement = L["{0}: solved in {1}.", solves.FirstOrDefault(solve => solve.Profile.Id == profile).Profile?.Name ?? Me.Name, Time(Shown.ActiveMs)].Value;
    }

    // After the last shape the order starts again from the first one.
    private void Step(int by)
    {
        if (!game.Solved || step + by < 1) return;
        celebrate = false;
        var steps = Shown.Steps;
        step = step + by > steps.Count ? 1 : step + by;
        Sound("plop", step);
        announcement = L["Shape {0} of {1}, placed at {2}.", step, steps.Count, Time(steps[step - 1].Ms)].Value;
    }

    private async Task LoadSolvesAsync()
    {
        if (!game.Daily || !game.Solved || Session.Api is not { } api) return;
        var board = game.Puzzle;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            var entries = await api.GetSharedBoardAsync("shapes", ShapesGame.ResultId(board.Seed), timeout.Token);
            await InvokeAsync(() =>
            {
                if (disposed || !ReferenceEquals(game.Puzzle, board)) return;
                var found = new List<(ListenerProfile Profile, ShapesGame Game)>();
                foreach (var entry in entries)
                    if (entry.Author != Session.User && Session.Profiles.FirstOrDefault(profile => profile.Id == entry.Author) is { } profile
                        && ShapesResult.From(entry) is { } result && ShapesGame.FromResult(result, board) is { } solve)
                        found.Add((profile, solve));
                solves = [.. found.OrderBy(solve => solve.Game.ActiveMs)];
                // The person being looked at is gone from the list: back to your own board.
                if (shownProfile != Session.User && solves.All(solve => solve.Profile.Id != shownProfile)) { shownProfile = Session.User; step = game.Steps.Count; }
                StateHasChanged();
            });
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }

    private DateOnly? PastDay(string seed) => Shapes.TryParseDaily(seed, out var day) && day != Today() ? day : null;

    private string DayName(DateOnly day) => day.ToString(Language.Hungarian ? "MMM d." : "ddd d MMM", Language.Culture);

    // Daily boards you solved before today, newest first. Boards solved with an older app have no order to show.
    private List<(DateOnly Day, ShapesResult Result)> PastBoards() =>
        [.. results.Where(result => result.Daily && result.Steps is not null && PastDay(result.Seed) is not null)
            .Select(result => (Day: PastDay(result.Seed)!.Value, Result: result)).OrderByDescending(board => board.Day)];
}
