using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    static readonly Dictionary<string,string> Tongues = new Dictionary<string,string> {
        ["en"]="English",["eng"]="English",["ja"]="Japanese",["jpn"]="Japanese",["es"]="Spanish",["spa"]="Spanish",
        ["fr"]="French",["fre"]="French",["fra"]="French",["de"]="German",["ger"]="German",["deu"]="German",
        ["it"]="Italian",["ita"]="Italian",["pt"]="Portuguese",["por"]="Portuguese",["ru"]="Russian",["rus"]="Russian",
        ["ko"]="Korean",["kor"]="Korean",["zh"]="Chinese",["chi"]="Chinese",["zho"]="Chinese",["hi"]="Hindi",["hin"]="Hindi",
        ["te"]="Telugu",["tel"]="Telugu",["ta"]="Tamil",["tam"]="Tamil",["ml"]="Malayalam",["mal"]="Malayalam",
        ["kn"]="Kannada",["kan"]="Kannada",["bn"]="Bengali",["ben"]="Bengali",["mr"]="Marathi",["mar"]="Marathi",
        ["pa"]="Punjabi",["pan"]="Punjabi",["ur"]="Urdu",["urd"]="Urdu",["ar"]="Arabic",["ara"]="Arabic",
        ["tr"]="Turkish",["tur"]="Turkish",["nl"]="Dutch",["dut"]="Dutch",["nld"]="Dutch",["sv"]="Swedish",["swe"]="Swedish",
        ["no"]="Norwegian",["nor"]="Norwegian",["da"]="Danish",["dan"]="Danish",["fi"]="Finnish",["fin"]="Finnish",
        ["pl"]="Polish",["pol"]="Polish",["cs"]="Czech",["cze"]="Czech",["ces"]="Czech",["el"]="Greek",["gre"]="Greek",["ell"]="Greek",
        ["he"]="Hebrew",["heb"]="Hebrew",["th"]="Thai",["tha"]="Thai",["vi"]="Vietnamese",["vie"]="Vietnamese",
        ["id"]="Indonesian",["ind"]="Indonesian",["uk"]="Ukrainian",["ukr"]="Ukrainian",["hu"]="Hungarian",["hun"]="Hungarian",
        ["ro"]="Romanian",["rum"]="Romanian",["ron"]="Romanian",["und"]="Unknown"
    };
    // "eng" → "English"; two tracks in one language get a number so they can be told apart.
    static string[] Named(string[] codes)
    {
        var names = codes.Select((c,i) => string.IsNullOrWhiteSpace(c) ? "Track " + (i+1) :
            Tongues.TryGetValue(c.Trim().ToLowerInvariant(),out var name) ? name : c.Trim().ToUpperInvariant()).ToArray();
        var seen = new Dictionary<string,int>();
        for (int i = 0; i < names.Length; i++)
        {
            string name = names[i];
            seen[name] = seen.TryGetValue(name,out int n) ? n+1 : 1;
            if (names.Count(x => x == name) > 1 || seen[name] > 1) names[i] = name + " " + seen[name];
        }
        return names;
    }

    (string name, string icon)[] PlayerButtons
    {
        get
        {
            var list = new List<(string,string)> { ("Audio and subtitles","Subtitles") };
            if (HasNext) list.Add(("Next episode","SkipForward"));
            list.Add(("Settings","GearSix"));
            return list.ToArray();
        }
    }
    static int ButtonWidth(string name, int size, bool icon) => Wide(name,size) + (icon ? size+22 : 0) + 64;

    void DrawTracks()
    {
        Box(0,0,1920,1080,.4f);
        Box(960,0,960,1080,.95f,false,0,"panel");
        string[] heads = { "Audio", "Subtitles" };
        for (int c = 0; c < 2; c++)
        {
            int x = 1020+c*420;
            Text(heads[c],x,72,380,T.Heading,1,true);
            var list = trackLists[c];
            if (list.Length == 0) { Text("None in this file",x,170,380,T.Meta,T.Faint); continue; }
            int at = trackIndex[c], start = Math.Max(0,Math.Min(at-5,list.Length-11));
            for (int i = start; i < Math.Min(start+11,list.Length); i++)
            {
                int y = 160+(i-start)*78;
                bool on = c == trackColumn && i == at, active = i == trackActive[c];
                if (on) Box(x-24,y,396,66,1,true,33,"trackfocus",true);
                if (active) Icon("Check",x,y+19,28,on);
                Text(list[i],x+44,y+13,310,T.Body,active || on ? 1 : T.Dim,active,ink:on);
            }
        }
    }

    // Everything else that can change while watching, in one list: the row under the remote is white, and each
    // row says what it is set to now.
    void DrawSettings()
    {
        Box(0,0,1920,1080,.4f);
        Box(1060,0,860,1080,.95f,false,0,"panel");
        Text("Settings",1120,72,700,T.Heading,1,true);
        var rows = SettingRows;
        for (int i = 0; i < rows.Length; i++)
        {
            int y = 168+i*84;
            bool on = i == settingIndex;
            if (on) Box(1096,y,788,70,1,true,35,"settingfocus",true);
            Text(rows[i].name,1128,y+14,420,T.Body,on ? 1 : .92f,on,ink:on);
            Text(rows[i].value,1440,y+16,412,T.Meta,on ? .8f : T.Faint,false,"right",on);
        }
        string id = rows[settingIndex].id;
        Text(id == "source" || id == "restart" || id == "share" ? "OK to open" : "OK to change",1128,980,700,T.Small,T.Faint);
    }

    // The film with nothing over it: playing, the remote at rest, and the controls' few seconds over.
    bool Bare => Page == Screen.Video && !tracks && !settings && !Time.Active && transport < 0 && Time.Playing &&
        clock.ElapsedMilliseconds > controlsUntil;

    void DrawVideo()
    {
        if (tracks) { DrawTracks(); return; }
        if (settings) { DrawSettings(); return; }
        var position = Time.Position;
        bool scrub = Time.Active;
        // An intro about to skip itself needs no button; one that won't does.
        var prompt = scrub ? null : NextPrompt ? nextAt > 0 ? "Next episode in " + Math.Max(1,(nextAt-clock.ElapsedMilliseconds+999)/1000) : "Next episode"
            : Skip != null && SkipsItself(out _) == null ? "Skip " + (Segment("intro") != null ? "intro" : "recap") : null;
        bool hidden = Bare;
        // The dimming goes down first, so the words and buttons on top of it stay at full strength.
        if (scrub) Shade("bottom",0,330,1920,750);
        else if (!hidden)
        {
            Shade("top",0,0,1920,300);
            Shade("bottom",0,560,1920,520);
        }
        if (!scrub && !string.IsNullOrWhiteSpace(player.Tracks?.Caption))
        {
            int size = new[] { 36,46,60 }[CaptionSize];
            Text(player.Tracks.Caption,197,(hidden ? 990 : 820)-size*5/2,1526,size,1,true,"center",lines:2);
        }
        if (prompt != null)
        {
            int w = ButtonWidth(prompt,30,true);
            Button(prompt,1824-w,hidden ? 930 : 780,72,transport < 0,"SkipForward","prompt",30,w,.34f);
        }
        if (hidden) return;
        const int x0 = T.Edge, wide = 1728, line = 892;
        if (scrub)
        {
            // The frame you'd land on in the middle, its neighbours ten seconds either side. Every picture has the
            // film's own shape and one size. The one under the marker is scaled up, never resized: on the TV a
            // picture whose view changes size keeps its old size inside it.
            const float big = 1.13f;
            double shape = FrameShape;
            int w = shape >= 16/9.0 ? 368 : (int)Math.Round(207*shape), h = shape >= 16/9.0 ? (int)Math.Round(368/shape) : 207;
            int midW = (int)Math.Round(w*big), midH = (int)Math.Round(h*big);
            // The marker's picture rests on the time below it, whatever the film's shape.
            int midX = 960-midW/2, midY = 757-midH;
            for (int slot = -2; slot <= 2; slot++)
            {
                double at = Time.Target + slot*10;
                if (at < 0 || at >= Time.Duration) continue;
                bool mid = slot == 0;
                int bw = mid ? midW : w, bh = mid ? midH : h;
                int x = mid ? midX : slot < 0 ? midX-(16+w)*-slot : midX+midW+16+(16+w)*(slot-1), y = mid ? midY : midY+(midH-h)/2;
                if (mid) Ring(x,y,bw,bh,14,"tilering");
                if (framesOff && !mid) continue;
                Box(x,y,bw,bh,.62f,false,14,"tileslot" + slot);
                Box(x,y,bw,bh,.07f,true,14);
                long second = (long)Math.Round(at);
                if (frameAt.TryGetValue(second,out var file)) Image(file,x,y,w,h,14,mid ? 1 : .8f,"frame","tile@" + second,mid ? big : 1);
                else if (framesOff) Text(Stamp(at),x,y+bh/2-27,bw,T.Heading,1,true,"center");
                // A picture on its way: the slot says which moment it will show.
                // The outer slots run off the screen's edges; their time sits in the part that shows.
                else if (!mid) Text(Stamp(at),Math.Max(x,0),y+bh/2-18,Math.Min(x+bw,1920)-Math.Max(x,0),T.Meta,T.Dim,false,"center");
                else Dots(x+bw/2-30,y+bh/2-6,of:"tile@" + second);
            }
            double delta = Time.Target-position;
            Text(Stamp(Time.Target),752,772,416,T.Heading,1,true,"center");
            Text((delta < 0 ? "−" : "+")+Stamp(Math.Abs(delta)),752,826,416,T.Meta,T.Dim,false,"center");
            Text("OK to play from here   ·   Back to cancel",520,966,880,T.Small,T.Faint,false,"center");
        }
        else
        {
            Text((string)media["name"],x0,56,1200,T.Display,1,true);
            Text(Join(Episode(media),(string)media["episodeTitle"]),x0,122,1200,T.Body,.86f);
            Text(Join(player.Mode,player.Tracks?.Format),1024,66,800,T.Small,T.Dim,false,"right");
            // Play stays under the left end of the timeline, where the time is. The few other buttons
            // sit together at the right end.
            bool main = transport < 0 && prompt == null;
            var buttons = PlayerButtons;
            Box(x0,964,72,72,main ? 1 : T.Raised,true,36,"btn:playpause");
            Icon(Time.Playing ? "Pause" : "Play",x0+18,982,36,main);
            int at = x0+wide-(buttons.Sum(b => ButtonWidth(b.name,T.Meta,true)+14)-14);
            for (int i = 0; i < buttons.Length; i++)
                at += Button(buttons[i].name,at,968,64,transport == i,buttons[i].icon,"player" + buttons[i].name,T.Meta) + 14;
        }
        double pos = scrub ? Time.Target : position;
        int progress = (int)(wide*Math.Min(1,pos/Math.Max(1,Time.Duration)));
        Box(x0,line,wide,6,.3f,true,3);
        if (scrub) Box(x0+(int)(wide*Math.Min(1,position/Math.Max(1,Time.Duration)))-2,line-7,4,20,.7f,true,2);
        Box(x0,line,progress,6,1,true,3);
        Box(x0+progress-11,line-8,22,22,1,true,11,"knob",true);
        Text(Stamp(pos),x0,line+18,300,T.Meta,1,true);
        Text(scrub ? Stamp(Time.Duration) : "−" + Stamp(Time.Duration-pos),1524,line+18,300,T.Meta,.9f,false,"right");
    }
}
