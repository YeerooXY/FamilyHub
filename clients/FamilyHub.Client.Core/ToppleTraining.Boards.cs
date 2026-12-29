namespace FamilyHub.Client.Core;

// The strategies of Topple from newbie to expert, with four boards each (docs/GAME-TRAINING.md). The middle of the course is patterns to
// know by heart (owner, 26 Dec 2026): how many moves and tiles each one takes. The first board of a pattern has only the tiles it needs.
// A search found the boards and TrainingChecks proves that each one needs its strategy.
// Each board: the floor from top to bottom, with the signs of ToppleBoard, and the tile the block stands on.
public static partial class ToppleTraining
{
    public static readonly IReadOnlyList<TrainingStrategy> Strategies =
    [
        new("stand-lie", 0, "Stand and lie", "Bring the block into the hole.", "The block covers one tile standing and two lying. It has to stand to drop into the hole.",
        [
            "##X###/######/######/######|3,2",
            "#####/#####/#####/##X##/#####|0,2",
            "#####/#####/#####/####X|0,1",
            "#####X/######/######/######|3,2"
        ]),
        new("sideways", 0, "Roll sideways", "Bring the block into the hole.", "A lying block rolled sideways moves one tile and stays lying.",
        [
            ".###/.##./X###|0,3",
            ".###/..##/..##/#X##|0,1",
            ".###/###./#X#.|1,2",
            "#../##X/###/###|2,0"
        ]),
        new("thirds", 1, "Three tiles forward", "Bring the block into the hole.", "Three tiles forward takes two moves: lie down, stand up. You need 4 tiles in a line.",
        [
            ".###/###X|1,0",
            "X######|0,6",
            "X######/#....#.|0,6",
            ".#.#./###X#/#.#../####./#####|4,3"
        ]),
        new("one-forward", 1, "One tile forward", "Bring the block into the hole.", "One tile forward takes three moves: lie down beside it, roll once, stand up. You need 6 tiles, 2 by 3.",
        [
            "##/##/#X|2,0",
            "###/##./#X#/###|2,0",
            "#####./####../X#####|2,4",
            "##X#.../######./.#####./.#...#./.....##|4,5"
        ]),
        new("two-forward", 1, "Two tiles forward", "Bring the block into the hole.", "Two forward takes four moves: lie down, roll twice, stand up. You need 3 by 3; the tile between can be a gap.",
        [
            "#.X/###/###|0,0",
            "X##/###/###/#.#/.##|2,0",
            "X#.##/#####/###.#/###..|1,0",
            "###X/#.#./###./###./###./####/##..|3,2"
        ]),
        new("lanes", 1, "Change lanes", "Bring the block into the hole.", "Three along and one aside takes three moves: lie down, roll once, stand up. You need 3 tiles in both lanes.",
        [
            "X./##/##/.#|3,1",
            "X#../##../###./.##./..##|3,1",
            "X###/####/.###/..##/..##|4,3",
            "#######/...###X/.#.#.../.###.../###..../#.#....|4,0"
        ]),
        new("turn", 2, "Where to turn", "Bring the block into the hole.", "The block turns only where it stands. Look for two free tiles on the side you want to go.",
        [
            "X.../#.../#.../####|3,3",
            "..#X/.###/##.#/####/#..#|3,0",
            "X#.##/#..##/#####/####./...#./...#.|0,3",
            "...###X/...#.##/.###.#./####.#./#.##.../#....../##.....|6,0"
        ]),
        new("diagonal", 2, "One tile diagonally", "Bring the block into the hole.", "One tile diagonally takes six moves, around a loop. You need 3 by 3 tiles; one corner can be missing.",
        [
            ".##/##X/###|2,1",
            "###/##X/###/##.|2,1",
            "##.../###../####X/.####|1,0",
            ".#.##/.#..#/X####/.####/.#.##|0,4"
        ]),
        new("detour", 2, "Go around", "Bring the block into the hole.", "When the block arrives lying the wrong way, take it around a loop and come back.",
        [
            "...#/..##/####/X###|2,2",
            ".####/.#X##/###../.#...|1,1",
            "#X#/###/###|2,1",
            "###.../###.../####../.###X#/.#....|4,1"
        ]),
        new("back", 2, "Back from the hole", "Bring the block into the hole.", "Start at the hole. The block has to lie on the two tiles next to it, so find the way there.",
        [
            "##./###/#X#|1,0",
            "####/###./#X#.|0,0",
            "...X/..##/..##/###./###.|1,2",
            "..##./X###./#####|1,2"
        ]),
        new("weak", 3, "Cross weak tiles", "Bring the block into the hole.", "Weak tiles hold a lying block and break under a standing one.",
        [
            "#~#/~##/#.~/.~X|1,2",
            "#~#./###~/#X~.|1,0",
            "~X##./#~#~~/.###.|1,0",
            "..#../.##~X/.~###/~#~..|2,2"
        ]),
        new("bridge", 3, "Switch and bridge", "Bring the block into the hole.", "A touch on the switch lowers the bridge. The next touch raises it again.",
        [
            ".##=/#oX./##=.|2,1",
            "..o##/...##/.####/##=##/X##..|0,4",
            "...#../o.##../#.X=##/#####./#...#=|3,0",
            "..####./.######/##.=o##/=#...#./X#.....|1,2"
        ]),
        new("lifts", 4, "Lifts", "Bring the block into the hole.", "A block that stands up on a lift comes out of the other one.",
        [
            "...#/.##O/X###/.##./..O.|1,2",
            "...##O/..###X/...###/O.....|2,4",
            "..O./X##./###./O###|3,1",
            ".##../###../.##../.OX#./.#O##|4,4"
        ]),
        new("falling", 4, "Falling tiles", "Bring the block into the hole.", "A small bright tile drops once the block has left it, so it carries the block once. Save it for the way you need.",
        [
            "####/#X##/#v##/####|2,3",
            "###X/.###/##v#/#v##/.#..|2,1",
            "..#../#.##./.###v/.#v##/X####|2,2",
            "#####./#v#..#/.##.##/.##v##/.####X/.###v.|0,3"
        ]),
        new("plan", 4, "Read the board", "Bring the block into the hole.", "Count the tiles to the hole both ways. Take threes first, then the patterns for one and two.",
        [
            "#.../###./###./####/##../#X##|0,0",
            ".....X/.##..#/####.#/######/.#####/...###|2,0",
            "#####./..####/.##.#./..#.../#.#.../####.#/#####X|2,4",
            "..##.../####.../#######/####.#./##...#./.X...##|5,5"
        ])
    ];
}
