# Kurulum rehberi (Yusuf için)

Bu adımları kendi bilgisayarında yap. Tahmini süre: 20-30 dakika.

## 1. Hazırlık (bir kez)

1. **Node.js 22** kur: https://nodejs.org (LTS).
2. **Ücretsiz Jira geliştirici sitesi** aç: https://go.atlassian.com/cloud-dev → site adı örneğin `coown-demo.atlassian.net`.
3. **API token** oluştur: https://id.atlassian.com/manage/api-tokens
4. Terminalde:
   ```bash
   npm install -g @forge/cli
   forge login          # e-posta + API token
   ```

## 2. Uygulamayı kaydet ve yükle

Proje klasöründe (`coown/`):

```bash
npm install
npm test               # 114 test geçmeli
forge register         # isim: CoOwn for Jira  → manifest.yml'deki app id güncellenir
forge deploy           # development ortamına yükler
forge install          # Ürün: Jira, site: coown-demo.atlassian.net
```

Kod değiştirince sadece `forge deploy` yeter. Canlı log için: `forge logs` veya geliştirme sırasında `forge tunnel`.

## 3. Jira'da ayarlar

1. **Bir proje** oluştur (Scrum veya Kanban, *company-managed* önerilir).
2. **Test kullanıcıları**: Settings → User management → 2-3 kullanıcı davet et (ikinci e-posta adreslerin olabilir). Birini projeye **ekleme** (yetkisiz kullanıcı demosu için).
3. **Workflow validator** (Done kilidi):
   - Project settings → Workflows → workflow'u düzenle.
   - *Done*'a giden geçişi seç → **Rules / Validators → Add** → **CoOwn - all co-owners finished** → kaydet ve yayınla.
4. **Rovo**: Rovo sitede açıksa *CoOwn Coordinator* agent'ı Rovo sohbetinde görünür. Görünmüyorsa: admin.atlassian.com → Rovo ayarlarından siteyi Rovo'ya aç.

## 4. Hızlı kontrol listesi

- [ ] Bir iş aç → sağ panelde **CoOwn team** görünüyor (görünmezse "Apps" düğmesinden aç).
- [ ] Kişi ekle → ekip ve paylar görünüyor, eklenen kişiye e-posta gidiyor.
- [ ] Projede olmayan kişiyi ekle → **reddediliyor**, Activity sekmesinde "BLOCKED" kaydı var.
- [ ] Herkes %100 olmadan Done'a taşı → **validator engelliyor**.
- [ ] Jira'da Assignee değiştir → CoOwn'da Responsible değişiyor.
- [ ] Proje menüsünde **CoOwn** sayfası açılıyor.
- [ ] JQL: `coownMember = currentUser()` sonuç veriyor.
- [ ] Rovo: "Who is working on DEMO-1 and how far are they?"

## 5. Devpost için kurulum linki

Jüri kendi sitesine kurabilmeli:

```bash
forge deploy -e production
forge install -e production --site coown-demo.atlassian.net
```

Sonra developer.console.atlassian.com → uygulama → **Distribution** → *Sharing*'i aç → çıkan **installation link**'i Devpost'a koy. (Distribution sayfasında gizlilik/veri soruları çıkarsa: veri sadece Forge storage'da, dışarı veri çıkışı yok.)

## Sorun giderme

- **"You cannot view this work item"** paneli boş: o kullanıcının projede Browse izni yok, beklenen davranış.
- **Validator görünmüyor**: `forge deploy` sonrası workflow editöründe sayfayı yenile; team-managed projelerde Rules sekmesine bak.
- **JQL alanları yok**: alanlar ancak CoOwn bir işe ilk kez yazdıktan sonra indekslenir; bir işte ekip oluştur ve 1-2 dakika bekle.
- **Hata ayıklama**: `forge logs -n 50`.
