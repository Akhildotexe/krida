using System;
using Newtonsoft.Json.Linq;

namespace Krida;

sealed partial class App
{
    void DrawVideo()
    {
        if (trackList != null)
        {
            Box(1090,0,830,1080,.95f);
            Text(subtitle ? "Subtitles" : "Audio",1160,86,660,48,1,true);
            int start = Math.Max(0,Math.Min(track-3,trackList.Length-8));
            for (int i = start; i < Math.Min(start+8,trackList.Length); i++)
                Pill(trackList[i],1150,200+97*(i-start),680,81,i == track,33,0);
            return;
        }
        var position = Time.Position;
        bool scrub = Time.Active;
        var prompt = scrub ? null : NextPrompt ? "Next episode" : Skip != null ?
            "Skip " + (Segment("intro") != null ? "intro" : "recap") : null;
        bool hidden = !scrub && transport < 0 && clock.ElapsedMilliseconds > controlsUntil;
        if (!scrub && !string.IsNullOrWhiteSpace(player.Tracks?.Caption))
            Text(player.Tracks.Caption,197,hidden && prompt == null ? 826 : 636,1526,45,1,true,"center",lines:2);
        if (prompt != null) Pill(prompt,1410,hidden ? 868 : 720,398,75,transport < 0,31,.4f,"SkipForward");
        if (hidden) return;
        Image("res:bottom",0,scrub ? 339 : 588,1920,scrub ? 741 : 492);
        if (scrub)
        {
            double delta = Time.Target-position;
            foreach (var sample in samples)
            {
                int slot = sample.Key;
                int x = 768+slot*382;
                if (slot == 0) Box(x-4,531,392,224,1,true,16);
                int w = slot == 0 ? 384 : 368;
                Image(sample.Value,x,slot == 0 ? 535 : 540,w,w*9/16,12,slot == 0 ? 1 : .72f,"frame","sample"+slot);
            }
            Text((delta < 0 ? "−" : "+")+Stamp(Math.Abs(delta)),620,777,680,41,1,true,"center");
        }
        else
        {
            Image("res:top",0,0,1920,309);
            var icons = new[] { "ArrowLeft","ArrowCounterClockwise","SkipForward" };
            var labels = new[] { "Back","Restart","Next episode" };
            for (int i = 0; i < (HasNext ? 3 : 2); i++)
            {
                int x = 114+i*108;
                bool active = transport == i+4;
                if (active) Box(x,76,78,78,1,true,39);
                Icon(icons[i],x+17,93,44,active);
                if (active) Text(labels[i],x-73,168,224,27,1,true,"center");
            }
            Text((string)media["name"],680,72,1128,39,1,true,"right");
            Text(Join(Episode(media),(string)media["episodeTitle"]),675,133,1133,31,.9f,false,"right");
            Text(Join(player.Mode,player.Tracks?.Format),645,188,1163,24,.78f,false,"right");
            bool main = transport < 0 && prompt == null;
            Box(122,811,94,94,main ? 1 : .18f,true,47);
            Icon(Time.Playing ? "Pause" : "Play",144,833,50,main);
            var actions = Transport;
            int x0 = HasNext ? 390 : 524;
            for (int i = 0; i < actions.Length; i++)
            {
                int w = i == 0 ? 328 : i == 1 ? 186 : i == 2 ? 232 : 304;
                Pill(actions[i],x0,948,w,69,transport == i,28,.19f,i == 0 ? "GearSix" : null);
                x0 += w+16;
            }
        }
        double pos = scrub ? Time.Target : position;
        int line = scrub ? 904 : 858;
        int progress = (int)(1220*Math.Min(1,pos/Math.Max(1,Time.Duration)));
        Text(Stamp(pos),213,line-24,178,32,1,true,"right");
        Box(420,line-4,1220,8,.42f,true,4);
        Box(420,line-4,progress,8,1,true,4);
        Box(411+progress,line-9,18,18,1,true,9);
        Text(Stamp(Time.Duration),1665,line-24,220,32,.95f);
        if (scrub) Text("OK  Play from here      Back  Cancel",520,963,880,27,.82f,false,"center");
    }
}
