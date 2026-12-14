using System;

namespace Krida;

// Shared by the native renderer and the recorded remote walk.
static class Motion
{
    // A picture or a row takes Travel to move. What shows where the remote is (an outline, a pill) takes Step, so
    // it keeps up with the remote. Opacity takes Dissolve, so what arrives is readable before it has stopped
    // moving. What leaves takes Leave: shorter and quieter than what arrives.
    public const int Travel = 320, Step = 200, Dissolve = 150, Leave = 120;

    // How Home, Search and the Library answer the remote.
    //
    // On Home the remote never moves: the wide card's frame is in one place, and titles come to it. So the frame
    // stays still (Still), and the picture inside it changes by the old one fading over the new one (Soft). A new
    // row arrives around the frame as one piece, from the side the remote moved to. Along a row the posters
    // glide behind the frame and the words under it fade in where they are.
    // A compact preview and an expanded row have different columns, so one is never interpolated into the other.
    // Presses that come quicker than a fade lasts get no fades and a shorter arrival: nothing is left half shown.
    public sealed class RowSlide
    {
        int? previous;
        (int tab, int row, int column, int scroll)? previousPosition;
        long last = -1000;

        // The arrival for a change of Home row: how far from its place the new row starts, and how long it takes.
        public (int offset, int span) Next(int? row, long now)
        {
            var from = previous;
            previous = row;
            if (!row.HasValue || !from.HasValue || row == from) return (0,0);
            var step = Step(row.Value-from.Value,now);
            return (step.offset,step.span);
        }

        (int offset, int span, bool quick) Step(int direction, long now, int limit = 32)
        {
            bool quick = now-last < Dissolve;
            last = now;
            int distance = Math.Min(limit,quick ? 12 : 32);
            return (Math.Sign(direction)*distance,quick || limit <= 8 ? 120 : 190,quick);
        }

        // Opening a title and returning shouldn't count as a move.
        public Slide Next(App app, long now)
        {
            var stage = app.Stage;
            if (stage != "home" && stage != "search" && stage != "library")
            {
                previousPosition = null;
                previous = null;
                return default;
            }
            var from = previousPosition;
            var at = app.BrowsePosition;
            previousPosition = at;
            bool quick = now-last < Dissolve;
            var vertical = Next(stage == "home" ? at.row : (int?)null,now);
            if (!from.HasValue) return default;
            var old = from.Value;
            if (old.tab != at.tab)
                return new Slide(app.ContentStart,app.ContentEnd,Step(at.tab-old.tab,now),horizontal:true,tab:true);
            if (stage == "home")
            {
                if (vertical.offset != 0)
                {
                    // Between rows the frame holds. To and from the featured title there is no frame to hold.
                    // Beside a frame that holds, the row comes half as far: its name and its words stop short of
                    // the outline they sit next to.
                    bool rows = old.row >= 0 && at.row >= 0;
                    if (rows) vertical.offset = Math.Sign(vertical.offset)*Math.Min(16,Math.Abs(vertical.offset));
                    return new Slide(app.ContentStart,app.ContentEnd,(vertical.offset,vertical.span,quick),
                        still:rows ? (app.FrameStart,app.FrameEnd) : (0,0),soft:rows && !quick);
                }
                if (at.row < 0 || old.column == at.column) return default;
                // Along a row the posters glide behind the frame on their own. The words under it change in place.
                var along = Step(at.column-old.column,now);
                return new Slide(app.CardsStart,app.CardsEnd,(0,Dissolve,along.quick),still:(app.FrameStart,app.FrameEnd),
                    soft:!along.quick);
            }
            // Keep the top edge below the heading, including on an upward reversal.
            int lines = old.row != at.row ? at.row-old.row : at.scroll-old.scroll;
            if (lines != 0) return new Slide(app.CardsStart,app.CardsEnd,Step(lines,now,12));
            if (old.column == at.column || app.FocusEnd == 0) return default;
            int columns = stage == "search" ? 4 : 5;
            return new Slide(app.FocusStart,app.FocusEnd,Step(at.column-old.column,now,8),
                horizontal:old.column/columns == at.column/columns);
        }
    }

    // What one press moves. Layers from Start to End arrive from (X,Y) over Span, except those from StillStart to
    // StillEnd, which keep their place. Soft: what leaves the still part fades out, and what arrives in place fades in.
    public readonly struct Slide
    {
        public readonly int Start, End, X, Y, Span, StillStart, StillEnd;
        public readonly bool Tab, Soft;
        public Slide(int start, int end, (int offset,int span,bool quick) step, bool horizontal = false, bool tab = false,
            (int start,int end) still = default, bool soft = false)
        {
            Start = start; End = end; Tab = tab; Soft = soft;
            StillStart = still.start; StillEnd = still.end;
            X = horizontal ? step.offset : 0;
            Y = horizontal ? 0 : step.offset;
            Span = step.span;
        }
    }

    // Every move follows a bezier from (0,0) to (1,1) with control points (Lead, speed × Lead) and (Tail, 1): it
    // sets off at "speed" and settles long, like a spring with no bounce. Speed is in distances per duration.
    // A move from rest has speed 0: it starts gently, so its first frame is a small step and not a jump.
    // A move that takes over from one still under way starts at the speed that one had (Carry), and the faster
    // it starts the later it slows (Tail). So presses that come quickly, and a held button, read as one movement
    // and not as a run of starts and stops: at ten presses a second a row's slowest frame is 0.88 of its fastest.
    public const float Lead = .22f, Slowest = -1, Fastest = 5;
    public static float Tail(float speed) => Math.Max(.06f,Math.Min(.8f,.3f*speed));

    // How far along a move is at a moment (0 to 1 of its duration), and how fast that is changing.
    public static (float progress, float rate) At(float speed, double moment)
    {
        if (moment <= 0) return (0,speed);
        if (moment >= 1) return (1,0);
        double tail = Tail(speed), first = speed*Lead, low = 0, high = 1;
        // The curve's time, 3s(1-s)²·Lead + 3s²(1-s)·tail + s³, only rises, so halving finds s.
        for (int i = 0; i < 24; i++)
        {
            double mid = (low+high)/2;
            if (3*mid*(1-mid)*(1-mid)*Lead + 3*mid*mid*(1-mid)*tail + mid*mid*mid < moment) low = mid; else high = mid;
        }
        double s = (low+high)/2;
        double progress = 3*s*(1-s)*(1-s)*first + 3*s*s*(1-s) + s*s*s;
        double rise = 3*first*(1-s)*(1-3*s) + 6*s*(1-s), run = 3*Lead*(1-s)*(1-3*s) + 3*tail*s*(2-3*s) + 3*s*s;
        return ((float)progress,(float)(rise/run));
    }

    // The speed for a move that takes over from one under way, when all that changes is one number (a size, or a
    // place it was already heading for): what was left of the old move, covered at the speed it had.
    public static float Carry(float speed, double moment)
    {
        var (progress,rate) = At(speed,moment);
        return progress > .999f ? 0 : Bound(rate/(1-progress));
    }

    // The same for a place: where the view is now, and the speed to set off at towards its new place. Only the
    // part of the old speed that points at the new place counts, so turning back starts by slowing down.
    public static float Carry(float speed, double moment, float fromX, float fromY, float toX, float toY,
        float nextX, float nextY, out float x, out float y)
    {
        var (progress,rate) = At(speed,moment);
        x = fromX + (toX-fromX)*progress;
        y = fromY + (toY-fromY)*progress;
        float dx = nextX-x, dy = nextY-y, far = dx*dx + dy*dy;
        return far < 1 ? 0 : Bound(((toX-fromX)*dx + (toY-fromY)*dy)*rate/far);
    }

    static float Bound(float speed) => Math.Max(Slowest,Math.Min(Fastest,speed));
}
