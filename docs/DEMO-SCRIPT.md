# Demo video senaryosu (~3 dakika, 5 dakikayı geçmemeli)

Kurallar: video YouTube'da **public** olmalı, uygulama gerçek Jira'da çalışırken gösterilmeli, dil **İngilizce** (veya İngilizce altyazı). Telifli müzik kullanmayın.

Hazırlık: Demo sitesinde `DEMO` projesi, `DEMO-1 "Checkout fails for saved cards"` işi (label: `payments`, component: `API`), 3 kullanıcı: **Alice** (admin), **Bob**, **Carol**; **Mallory** projede değil. Geçmişte Bob'un çözdüğü 2-3 `payments` işi olsun (öneri ekranı dolu görünsün). İki tarayıcı profili: Alice ve Bob.

| Süre | Ekran | İngilizce anlatım (aynen okunabilir) |
|---|---|---|
| 0:00-0:20 | Jira işi, tek Assignee alanı | "Jira lets one person own a work item. Real work is shared, but multi-assignee apps just add names, and then nobody is accountable. CoOwn fixes that." |
| 0:20-0:50 | CoOwn panel → Bob'u Contributor, Carol'ı Reviewer ekle | "Alice stays responsible, synced with the Jira assignee. Bob joins as contributor, Carol as reviewer. Shares are split automatically." |
| 0:50-1:10 | Mallory'yi eklemeye çalış → uyarı; Activity sekmesinde BLOCKED kaydı | "Mallory can't see this project. Other apps would add her and leak the item through notifications. CoOwn checks Jira permissions and blocks it, and logs the attempt." |
| 1:10-1:30 | Split work: Alice 70 / Bob 30 | "The responsible person decides who owns how much. Progress is weighted by these shares." |
| 1:30-2:00 | Bob profili: %100 "Mark my part done"; Alice işi Done'a taşımaya çalışır → validator mesajı | "Each person reports only their own progress. Alice tries to close the item, but CoOwn's workflow validator stops it: Alice is not finished and the reviewer hasn't approved." |
| 2:00-2:15 | Alice %100, Carol Approve, Done başarılı | "When everyone is done and Carol approves, the item closes." |
| 2:15-2:30 | Activity: "Audit trail verified" | "Every change is chained with SHA-256 in Forge storage, so history can't be silently edited." |
| 2:30-2:45 | Proje menüsü → CoOwn → Workload sekmesi | "The workload page shows who carries the most open shared work, only from items you're allowed to see." |
| 2:45-3:05 | Rovo sohbeti: "Who should I add as a co-owner on DEMO-2?" ve "Who is overloaded in DEMO?" | "The CoOwn Coordinator Rovo agent suggests people based on similar work and current load, with the same permission checks. The same tools are available through MCP." |
| 3:05-3:15 | Logo / tek cümle | "CoOwn: share the work, keep the accountability. Runs on Atlassian, no data leaves Jira." |

İpuçları: 1080p kaydedin, tarayıcı zoom %110, bildirim/sekme kalabalığını kapatın. Her sahneyi ayrı çekip birleştirmek daha kolay.
