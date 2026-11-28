# FeedWise

> A modern, intelligent RSS reader with AI-powered categorization

## ✨ Highlights

- **🤖 AI-Powered Organization** – Automatically categorize your feeds using intelligent analysis
- **🎨 Beautiful Interface** – Clean, distraction-free reading experience with dark/light themes
- **⚡ Smart Syncing** – Automatic content updates with deduplication
- **🔐 Flexible Permissions** – Role-based access for individuals and teams
- **📱 Anywhere Access** – Web-based reader available on any device

## 🌟 Core Features

### Intelligent Feed Management

- Subscribe to unlimited RSS feeds
- Automatic content fetching and updates
- AI-generated categories for easy organization
- Filter and browse by source or category
- Manual refresh when you need it now

### Reading Experience

- Clean, article-focused layout
- Dark and light theme options
- Automatic theme switching based on system preferences
- High-contrast, eye-friendly design
- Incremental content loading – only new articles appear

### User Management

- Multi-user support with individual accounts
- Three permission tiers:
  - **User** – Personal feed management
  - **Admin** – Backend oversight
  - **Super Admin** – Full platform control
- First registered user becomes Admin automatically

### Advanced Features

- Scheduled auto-refresh with configurable intervals
- OPML import/export for easy migration
- Platform-wide configuration management
- Built-in scheduler controls (start/stop/restart)

## 🚀 Planned Features

- [ ] Read/unread status tracking
- [ ] Bookmark and save favorites
- [ ] Full-text search

## 🐳 Background Worker & Deployment

Automatic syncing and AI scoring run in a long-lived worker process. In the
Docker image, `supervisord` starts both the Next.js server (`web`) and the
worker (`worker`); the worker can be disabled with `WORKER_ENABLED=false`.

This worker requires Docker/supervisor. Vercel serverless deployments cannot
run it, so there you only have manual refresh and previously computed scores.

## 📄 License

MIT
