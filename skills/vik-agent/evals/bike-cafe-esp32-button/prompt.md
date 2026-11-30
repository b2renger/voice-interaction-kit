---
tags: [vik-agent]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

I run a bike repair café on Saturdays, 10am to 4pm, at the community centre. I'd like a VIK agent at the entrance: it tells people our hours and the prices of common repairs (flat tyre 5 euros, brake adjustment 8 euros, new chain 12 euros plus the part, gear tuning 6 euros). When someone presses the big button on our ESP32 (it sends /cafe/button 1 when pressed and 0 when released), it should welcome them and ask what's wrong with their bike. Can you make the file?
