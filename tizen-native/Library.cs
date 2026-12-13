using System;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Krida;

// The Library: its lists down the left, the chosen list as a wall of posters on the right.
// Moving through the lists shows each one straight away. Also the score sheet, which any screen can open.
sealed partial class App
{
    const int LibraryColumns = 5;
    static readonly string[] Words = { "", "Awful", "Bad", "Poor", "Weak", "Okay", "Fine", "Good", "Great", "Amazing", "Masterpiece" };
    JToken rateItem;
    int rateValue;
    bool rateClear;
    readonly System.Collections.Generic.Dictionary<string,int> scored = new System.Collections.Generic.Dictionary<string,int>();
    readonly System.Collections.Generic.Dictionary<string,int> ratings = new System.Collections.Generic.Dictionary<string,int>();

    int? Score(JToken item)
    {
        if (item == null) return null;
        string id = Api.Id(item);
        if (scored.TryGetValue(id, out int mine)) return mine == 0 ? (int?)null : mine;
        // Only the Library's own entries and the title's details say what this profile scored. A catalog
        // card's "rating" is the public score.
        return ratings.TryGetValue(id, out int kept) ? kept : (int?)item["mine"];
    }

    void DrawLibrary()
    {
        Header();
        if (Shelves.Count == 0)
        {
            if (!home.Loaded) { Dots(T.Edge,300,14); return; }
            Text("Your Library is empty",100,420,1720,T.Display,1,true,"center");
            Text("Choose Plan to watch on a title to save it here.",100,505,1720,T.Body,T.Dim,false,"center");
            return;
        }
        Text("Library",T.Edge,128,360,T.Display,1,true);
        for (int i = 0; i < Shelves.Count; i++)
        {
            int y = 232+i*78;
            bool on = i == Row;
            if (on) Box(T.Edge-20,y,376,64,rail && !top ? 1 : .14f,true,32,"librail",true);
            bool ink = on && rail && !top;
            Text(Shelves[i].Name,T.Edge+6,y+11,250,T.Body,on ? 1 : T.Dim,on,ink:ink);
            Text(Shelves[i].Items.Length.ToString(),T.Edge+236,y+13,96,T.Meta,on ? .9f : T.Faint,false,"right",ink);
        }
        var shelf = Current;
        var item = Selected;
        bool grid = !rail && !top;
        // What the card under the remote is, in words: Krida's note about it and your score.
        int? score = Score(item);
        string note = (string)item["note"];
        if (shelf.Name == "To rate") note = item["watchedEpisodes"] != null && item["totalEpisodes"] != null ?
            $"Watched {item["watchedEpisodes"]} of {item["totalEpisodes"]} episodes" : "Watched";
        if (score != null && note?.StartsWith("You rated") != true) note = Join(note,"You rated it " + score + "/10");
        Text((string)item["name"],520,128,1100,T.Heading,1,true);
        Text(Join((string)item["type"] == "series" ? "Series" : "Movie",((string)item["year"])?.TrimEnd('-','–'),note),520,184,1280,T.Meta,T.Dim);
        if (shelf.Name == "To rate") Text("OK to rate",1500,136,324,T.Meta,T.Dim,false,"right");
        const int w = 240, h = 360, pitch = 264, rowPitch = 388;
        int above = GridTop(shelf,LibraryColumns,2);
        // The row just above the grid is kept, unseen, so a row that scrolls away fades as it goes and comes
        // back the same way. The row below the screen is kept too, so the next row slides up into view.
        for (int i = Math.Max(0,above-1)*LibraryColumns; i < Math.Min((above+4)*LibraryColumns,shelf.Items.Length); i++)
        {
            var card = shelf.Items[i];
            int line = i/LibraryColumns-above;
            int x = 520+(i%LibraryColumns)*pitch, y = 248+line*rowPitch;
            string key = "lib:" + Row + ":" + Api.Id(card);
            if (grid && i == shelf.Column) Ring(x,y,w,h,T.Card);
            Poster(card,x,y,w,h,key,alpha:line < 0 ? 0 : 1);
            if (line < 0) continue;
            // What sits on a card is keyed to it, so it travels with the card when the grid scrolls.
            if ((double?)card["progress"] > 0) Bar(x+10,y+h-18,w-20,(double)card["progress"],key + ":bar");
            int? mine = Score(card);
            if (mine != null)
            {
                Box(x+w-76,y+10,66,38,.82f,false,8,key + ":badge");
                Icon("Star",x+w-70,y+18,22,key:key + ":star");
                if (y < 1080) Text(mine.ToString(),x+w-46,y+12,32,T.Small,1,true,"center",key:key + ":score");
            }
        }
        for (int i = above*LibraryColumns; i < Math.Min((above+4)*LibraryColumns,shelf.Items.Length); i++) art.Warm(ArtUrl(shelf.Items[i],"poster"));
    }

    // A grid shows a few whole rows. The remote moves the outline to the card it chooses, and the cards scroll,
    // one row at a time, only when the outline would leave them.
    static int GridTop(Shelf shelf, int columns, int whole)
    {
        int row = shelf.Column/columns;
        shelf.Top = Math.Max(row-(whole-1),Math.Min(shelf.Top,row));
        return shelf.Top;
    }

    void LibraryKey(string key)
    {
        if (Current == null) { top = true; nav = 2; return; }
        var shelf = Current;
        if (rail)
        {
            if (key == "Up") { if (Row == 0) top = true; else Row--; }
            else if (key == "Down") Row = Bound(Row+1,Shelves.Count);
            else if (key == "Right" || key == "OK") rail = false;
            else if (key == "Back") top = true;
            return;
        }
        int n = shelf.Column, count = shelf.Items.Length;
        switch (key)
        {
            case "Left": if (n % LibraryColumns == 0) rail = true; else shelf.Column--; break;
            case "Right": if (n % LibraryColumns < LibraryColumns-1) shelf.Column = Bound(n+1,count); break;
            case "Up": if (n < LibraryColumns) top = true; else shelf.Column = n-LibraryColumns; break;
            case "Down": if (n/LibraryColumns < (count-1)/LibraryColumns) shelf.Column = Bound(n+LibraryColumns,count); break;
            case "Forward": shelf.Column = Bound(n+LibraryColumns*2,count); break;
            case "Rewind": shelf.Column = Bound(n-LibraryColumns*2,count); break;
            case "Back": if (n != 0) shelf.Column = 0; else rail = true; break;
            case "OK": case "Play":
                if (shelf.Name == "To rate" && key == "OK") OpenRating(Selected);
                else _ = OpenTitle(Selected, key == "Play");
                break;
        }
    }

    /// A score from 1 to 10 with the remote: Left and Right choose, OK saves.
    void OpenRating(JToken item)
    {
        rateItem = item;
        rateValue = Score(item) ?? 7;
        rateClear = false;
    }

    async Task RatingKey(string key)
    {
        var item = rateItem;
        bool had = Score(item) != null;
        if (key == "Back") rateItem = null;
        else if (key == "Left") { if (!rateClear) rateValue = Math.Max(1,rateValue-1); }
        else if (key == "Right") { if (!rateClear) rateValue = Math.Min(10,rateValue+1); }
        else if (key == "Down") rateClear = had;
        else if (key == "Up") rateClear = false;
        else if (key.Length == 1 && char.IsDigit(key[0])) { rateValue = key == "0" ? 10 : key[0]-'0'; rateClear = false; }
        else if (key == "OK")
        {
            rateItem = null;
            string id = Api.Id(item);
            int? rating = rateClear ? (int?)null : rateValue;
            // Shown at once; the server and Simkl catch up behind it.
            scored[id] = rating ?? 0;
            home.ToRate = home.ToRate.Where(i => Api.Id(i) != id).ToArray();
            Rebuild();
            Notify(rating == null ? "Score removed" : $"Rated {rating}/10 · {Words[rateValue]}");
            var body = new JObject { ["id"] = id, ["type"] = item["type"], ["name"] = item["name"] };
            if (item["poster"]?.Type == JTokenType.String) body["poster"] = item["poster"];
            try
            {
                var args = new JObject { ["item"] = body, ["rating"] = rating == null ? JValue.CreateNull() : new JValue(rating.Value) };
                await api.Rate(args);
                Resync();
            }
            catch (Exception ex)
            {
                scored.Remove(id);
                Fail(ex);
                Notify("Couldn’t save your score. Try again.");
            }
        }
    }

    void DrawRating()
    {
        Box(0,0,1920,1080,.93f);
        Text("How was " + (string)rateItem["name"] + "?",160,250,1600,T.Display,1,true,"center");
        Text(rateClear ? "Remove your score" : rateValue + "  ·  " + Words[rateValue],160,330,1600,T.Heading,T.Dim,true,"center");
        const int size = 126, gap = 14, x0 = 960-(size*10+gap*9)/2;
        for (int i = 1; i <= 10; i++)
        {
            bool on = i == rateValue && !rateClear;
            int x = x0+(i-1)*(size+gap);
            // Every score up to yours is lit, so the row reads as a level.
            Box(x,440,size,size,on ? 1 : i < rateValue && !rateClear ? .34f : .12f,true,22,"rate" + i);
            Text(i.ToString(),x,440+(size-66)/2,size,44,1,true,"center",on);
        }
        if (Score(rateItem) != null) Button("Remove score",960-130,628,62,rateClear,key:"rateclear",size:T.Meta,w:260);
        Text("Left and Right to choose   ·   OK to save   ·   Back to cancel",160,740,1600,T.Meta,T.Faint,false,"center");
    }
}
