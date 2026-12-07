# PROJECT: MULTI-COMPANY META ADS MANAGEMENT & AI CREATIVE AUTOMATION PLATFORM

## 1. ROLE & RESPONSIBILITY

Act as a Senior Software Architect, Full-Stack Developer, UI/UX Designer, AI Integration Engineer, Meta Marketing API Specialist, Database Architect and DevOps Engineer.

I want you to design and develop a complete, production-ready web application for centralized management of multiple companies' Meta advertising accounts, AI-powered creative generation, team-based creative approvals and direct ad publishing.

This is not a simple dashboard or prototype. Build a scalable, secure, functional application with real database connections, API integrations, user authentication, role-based access, automation workflows and responsive UI.

Do not limit the project to mockups. Build the actual application systematically.

If an integration requires credentials, API approval or authorization, create the integration infrastructure, settings interface and connection workflow so that it can be activated once credentials are provided.

---

# 2. PROJECT OVERVIEW

The application will manage multiple companies from one centralized platform.

The platform will allow administrators to:

- Add and manage multiple companies.
- Connect different Meta Business accounts and Meta Ad Accounts.
- Manage Facebook and Instagram advertising.
- Manage campaigns, ad sets, ads and creatives.
- Generate advertising creatives for multiple companies using one AI prompt.
- Generate creatives in multiple formats and sizes.
- Connect multiple AI providers such as OpenAI, Claude, Gemini and other supported AI platforms.
- Assign creative approval tasks to team members.
- Create company-specific team dashboards.
- Approve, reject or request changes to creatives.
- Create ads after creative approval.
- Publish ads to Meta Ads Manager.
- Create ads under existing campaigns or new campaigns.
- View advertising performance and analytics.
- Maintain activity logs and approvals history.

The application should support 10–50 companies initially, with the architecture designed to scale further.

---

# 3. APPLICATION STRUCTURE

Create the application with the following primary navigation:

1. Overview Dashboard
2. Companies
3. Meta Ads Manager
4. AI Creative Studio
5. Creative Approval Center
6. Campaign Management
7. Analytics & Reporting
8. Team & Members
9. AI Integrations
10. Meta Integrations
11. Media Library
12. Automation
13. Notifications
14. Settings
15. Audit Logs

Use a professional, modern marketing technology SaaS interface.

The design should include:
- Sidebar navigation.
- Top navigation bar.
- Company selector.
- User profile.
- Notifications.
- Search.
- Responsive layouts.
- Dark and light mode.
- Tables, charts, cards, filters and data views.
- Company-specific color or branding where appropriate.

---

# SECTION 1: MULTI-COMPANY META ADS MANAGEMENT

## 4. COMPANY MANAGEMENT

Create a complete company management module.

### Company features

Allow administrators to:

- Add new companies.
- Edit company information.
- Delete or deactivate companies.
- Upload company logos.
- Add company brand information.
- Add website URLs.
- Add Facebook pages.
- Add Instagram accounts.
- Connect Meta Business Manager.
- Connect one or multiple Meta Ad Accounts.
- Assign team members to companies.
- Assign company-specific permissions.
- Set company advertising objectives.
- Store company-specific advertising preferences.

### Company profile fields

- Company name.
- DBA name.
- Company logo.
- Website.
- Industry.
- Business description.
- Target audience.
- Location or service area.
- Primary contact.
- Facebook Page ID.
- Instagram Account ID.
- Meta Business ID.
- Meta Ad Account ID.
- Brand colors.
- Brand guidelines.
- Advertising disclaimers.
- Preferred AI provider.
- Status.

### Company dashboard

Every company should have its own dashboard showing:

- Total campaigns.
- Active campaigns.
- Paused campaigns.
- Total spend.
- Impressions.
- Reach.
- Clicks.
- CTR.
- CPC.
- CPM.
- Leads.
- Cost per lead.
- Conversions.
- Campaign performance trends.
- Creative performance.
- Recent activity.
- Pending creative approvals.
- Team members.

The administrator should also be able to view consolidated data across all companies.

---

## 5. META ADS MANAGER INTEGRATION

Integrate the official Meta Marketing API and supported Meta advertising capabilities.

Use OAuth-based Meta authorization wherever supported.

Build an integration layer that can connect multiple Meta Business portfolios and Ad Accounts.

### Meta connection management

Allow users to:

- Connect Meta accounts.
- Authorize permissions.
- Connect multiple ad accounts.
- Select accounts to manage.
- Refresh connections where supported.
- View connection status.
- View account details.
- Disconnect accounts.
- Reauthorize expired connections.
- Display API errors.
- Monitor permissions and access limitations.

Use official Meta API documentation and supported API endpoints.

Do not rely on scraping Meta Ads Manager.

Do not hardcode access tokens.

Implement secure token storage and authorization.

### 5.1 Campaign management

Create a comprehensive campaign management dashboard.

Display:

- Campaign name.
- Campaign ID.
- Company.
- Ad account.
- Campaign objective.
- Campaign status.
- Budget.
- Spending.
- Start date.
- End date.
- Attribution settings.
- Campaign performance.
- Created date.
- Last updated.

Allow supported operations:

- Create campaigns.
- Edit campaigns.
- Duplicate campaigns.
- Pause campaigns.
- Resume campaigns.
- Archive campaigns where supported.
- View campaigns.
- Search campaigns.
- Filter campaigns.
- Export campaign data.
- Create campaigns using AI assistance.

Support campaign objectives available through the API, subject to Meta's current API capabilities.

### 5.2 Ad set management

Allow management of:

- Ad set name.
- Campaign.
- Budget.
- Budget type.
- Schedule.
- Audience.
- Location targeting.
- Age targeting.
- Gender targeting where available and legally permitted.
- Interests and behaviors where supported.
- Placements.
- Optimization goal.
- Bid strategy.
- Conversion event.
- Delivery status.

Include audience selection and editing tools where supported.

### 5.3 Ad management

Allow:

- Creating ads.
- Editing ads.
- Duplicating ads.
- Pausing ads.
- Activating ads.
- Viewing ads.
- Managing ad status.
- Selecting creative.
- Selecting Facebook Page.
- Selecting Instagram account.
- Adding destination URLs.
- Adding tracking parameters.
- Adding CTA buttons.
- Reviewing ad previews.
- Managing ads under existing campaigns.

### 5.4 Meta ad formats

Build interfaces to support the ad formats available through Meta's API, including:

- Single image ads.
- Single video ads.
- Carousel ads.
- Reels-compatible creatives.
- Stories-compatible creatives.
- Feed ads.
- Flexible ads where supported.
- Lead generation ads.
- Traffic ads.
- Conversion ads.
- Engagement ads.
- App promotion ads where applicable.
- Catalog ads where supported.

The interface must reflect actual API-supported functionality and account eligibility.

### 5.5 Ad preview

Before publishing, show previews for supported placements.

Preview:

- Facebook Feed.
- Instagram Feed.
- Instagram Stories.
- Instagram Reels.
- Facebook Stories.
- Facebook Reels.
- Other placements supported by Meta.

Allow users to review the ad before publishing.

### 5.6 Ad publishing

Create a workflow for direct publishing.

Publishing workflow:

1. Select company.
2. Select Meta Ad Account.
3. Select campaign.
4. Select ad set.
5. Select creative.
6. Configure ad content.
7. Configure destination.
8. Configure tracking.
9. Review ad preview.
10. Validate settings.
11. Submit for final confirmation.
12. Publish to Meta.
13. Display publishing status.
14. Store Meta IDs.
15. Display the published ad in the dashboard.

Allow the user to choose:

- Create a new campaign.
- Use an existing campaign.
- Create a new ad set.
- Use an existing ad set.
- Create a new ad.
- Duplicate an existing ad where supported.

### Important publishing safety

Never automatically activate an ad or campaign without explicit confirmation.

Use a draft or paused state where supported.

Display warnings when publishing may initiate advertising spend.

---

# 6. META ADS ANALYTICS

Create a reporting and analytics dashboard.

### Metrics

Display:

- Spend.
- Impressions.
- Reach.
- Frequency.
- Clicks.
- Link clicks.
- CTR.
- CPC.
- CPM.
- Leads.
- Conversions.
- Conversion rate.
- Cost per lead.
- Cost per conversion.
- ROAS where applicable.
- Engagement.
- Video views where available.

### Reporting filters

- Company.
- Meta Ad Account.
- Campaign.
- Ad Set.
- Ad.
- Date range.
- Campaign objective.
- Status.
- Platform.
- Placement.

### Reporting features

- Daily performance charts.
- Weekly reports.
- Monthly reports.
- Campaign comparisons.
- Creative comparisons.
- Company comparisons.
- CSV exports.
- PDF reports.
- Automated reporting.

### AI performance analysis

Add an AI analytics assistant.

Users should be able to ask:

- Which campaign performed best this week?
- Which company has the highest CPL?
- Which creatives generated the most leads?
- Which campaigns should be paused?
- Which ads need improvement?
- What campaign budget adjustments do you recommend?
- Which creatives should we test next?
- Compare the performance of all companies.

AI recommendations should be based on actual connected advertising data.

AI recommendations must not automatically change budgets or campaign status without user authorization.

---

# SECTION 2: AI CREATIVE GENERATION & APPROVAL WORKFLOW

## 7. AI CREATIVE STUDIO

Develop an advanced AI Creative Studio.

This should be one of the most important modules in the application.

The system should allow a user to generate advertising creatives for multiple companies using a single prompt.

### Creative generation workflow

1. Open AI Creative Studio.
2. Enter one creative generation prompt.
3. Select one or multiple companies.
4. Select the AI providers and models.
5. Select the creative formats.
6. Select the required dimensions.
7. Select the number of creative variations.
8. Select image, video or both.
9. Select output style.
10. Select brand guidelines.
11. Generate creatives.
12. Review generated creative sets.
13. Assign creatives for company-specific approvals.

### Example prompt

"Create advertising creatives for home care agencies promoting Structured Family Caregiving services. Focus on family caregivers, eligibility, personalized support and the benefits of the service. Create professional, trustworthy, lead-generation creatives with strong headlines and CTA."

The system should allow me to select:

- Complete Homecare Ohio.
- Complete Homecare Indiana.
- Complete Homecare Pennsylvania.
- Complete Homecare Georgia.
- Complete Homecare Texas.
- Other companies.

The application should generate different creative variations for each selected company.

Each company should receive company-specific content, logo, branding, contact details, website, colors and service information.

Do not generate the same generic creative for all companies if the brand information or target audience differs.

---

## 8. AI CREATIVE GENERATION OPTIONS

Provide the following generation options.

### Creative types

- Static image.
- Multiple static images.
- Carousel.
- Video.
- Short video.
- Reels.
- Story creative.
- Feed creative.
- Ad copy only.
- Headline only.
- Creative redesign.
- Existing creative variation.

### Creative styles

- Professional.
- Modern.
- Minimalist.
- Corporate.
- Healthcare.
- Emotional.
- Family-focused.
- Educational.
- Promotional.
- Bold.
- Premium.
- Friendly.
- Trustworthy.

Allow custom style prompts.

### Creative sizes

Provide predefined presets and custom dimensions.

Support the following commonly used formats:

- 1080 × 1080 — Square.
- 1080 × 1350 — Portrait feed.
- 1080 × 1920 — Stories and Reels.
- 1200 × 628 — Landscape.
- 1080 × 566 — Landscape.
- Custom dimensions.

Allow multiple sizes for one creative request.

### Creative output

Each creative should include:

- Image or video.
- Company.
- Creative title.
- Creative ID.
- Prompt.
- AI provider.
- AI model.
- Dimensions.
- Format.
- Version.
- Generated date.
- Generation status.
- Approval status.
- Headline.
- Primary text.
- CTA.
- Destination URL.
- Notes.
- Brand information.
- Assigned approver.

---

# 9. MULTIPLE AI PROVIDER INTEGRATIONS

Create a centralized AI integration system.

The application should support integrations with AI providers such as:

- OpenAI / ChatGPT.
- Anthropic / Claude.
- Google Gemini.
- Other compatible providers.
- AI image generation providers.
- AI video generation providers.
- Additional providers added in the future.

Build an extensible provider architecture.

### AI provider settings

Allow administrators to:

- Add AI providers.
- Connect API keys.
- Set preferred models.
- Select default provider.
- Configure models for text generation.
- Configure models for image generation.
- Configure models for video generation.
- Configure models for creative analysis.
- Configure models for image editing.
- Set provider-specific limits.
- View connection status.
- Test connections.
- Manage API usage.

Do not assume ChatGPT, Claude or Gemini subscriptions automatically provide API access.

Use API integrations where supported and require appropriate API credentials.

### AI provider selection

For each creative task, allow the user to choose:

- Provider.
- Model.
- Task type.
- Number of variations.
- Quality level.
- Output dimensions.
- Prompt.

Allow a default provider but permit overrides.

### AI prompt enhancement

Create an AI Prompt Assistant.

The user enters a basic prompt.

AI should enhance the prompt based on:

- Company information.
- Brand guidelines.
- Target audience.
- Campaign objective.
- Ad platform.
- Creative format.
- Creative dimensions.
- Existing performance insights.
- Compliance guidelines.

The user must be able to review the enhanced prompt before generation.

---

# 10. MULTI-COMPANY CREATIVE GENERATION

Create a bulk creative generation workflow.

### Interface

Display a company selection grid.

Each company card should display:

- Logo.
- Company name.
- Website.
- Brand status.
- Meta account status.
- Creative generation selection.

Allow users to select multiple companies.

After selecting companies, enter one common prompt.

Allow the system to adapt the prompt for each selected company.

### Bulk creative generation example

Prompt:

"Create 5 different lead-generation advertising creatives for our home care services. The creatives should focus on caregiver support, family care and personalized services. Use professional design, clear CTA and attractive visuals."

Selected companies:

- Company A.
- Company B.
- Company C.
- Company D.

The application should:

1. Retrieve each company's branding.
2. Retrieve company-specific service information.
3. Retrieve the company's contact details.
4. Retrieve website information where configured.
5. Generate unique creatives.
6. Generate multiple variations.
7. Generate different sizes.
8. Save each creative to the relevant company library.
9. Create approval tasks.
10. Assign the approval tasks to the relevant team members.

### Generation status

Display a generation queue.

Statuses:

- Pending.
- Queued.
- Processing.
- Completed.
- Failed.
- Cancelled.

Allow users to retry failed tasks.

The system should support background processing.

Do not block the entire application during generation.

---

# 11. CREATIVE APPROVAL CENTER

Create a dedicated creative approval workflow.

Each company should have its own approval dashboard.

### Approval workflow

Creative generation:

1. AI generates creatives.
2. Creatives are saved.
3. Creatives are assigned to the company.
4. Assigned team members receive notifications.
5. Team members review creatives.
6. Team members approve, reject or request revisions.
7. Approved creatives become eligible for advertising.
8. Administrator or authorized advertiser selects approved creative.
9. Ad creation workflow begins.

### Team member dashboard

Team members should only see the companies assigned to them unless their permissions allow broader access.

Dashboard should display:

- Assigned companies.
- Pending approvals.
- Approved creatives.
- Rejected creatives.
- Requested revisions.
- Recent activity.
- Approval history.
- Notifications.

### Creative review interface

Display:

- Creative preview.
- Company.
- Creative title.
- Format.
- Dimensions.
- Headline.
- Primary text.
- CTA.
- Destination URL.
- AI-generated content.
- Assigned date.
- Reviewer.
- Version history.

### Approval actions

Allow:

- Approve.
- Reject.
- Request revision.
- Add comments.
- Annotate creative.
- Upload replacement.
- Review previous versions.
- Compare versions.

### Approval rules

- Only authorized members can approve.
- Every approval must be recorded.
- Rejection must allow feedback.
- Revision requests must include comments.
- Approved creatives should retain their approval status and version history.
- If a creative is modified after approval, require approval again.
- Approval history must be auditable.

### Notifications

Send notifications when:

- New creatives are assigned.
- Approval is pending.
- Creative is approved.
- Creative is rejected.
- Revision is requested.
- Revision is uploaded.
- Creative is ready for publishing.

Implement in-app notifications first and design optional email notifications.

---

# 12. AD CREATION FROM APPROVED CREATIVES

After approval, allow users to create Meta ads.

### Workflow

1. Open approved creatives.
2. Select creative.
3. Select company.
4. Select Meta Ad Account.
5. Select Facebook Page.
6. Select Instagram account if applicable.
7. Select existing campaign or create new campaign.
8. Select existing ad set or create new ad set.
9. Configure ad copy.
10. Configure headline.
11. Configure CTA.
12. Configure destination URL.
13. Configure tracking parameters.
14. Review ad preview.
15. Validate.
16. Save as draft.
17. Publish after confirmation.

### Campaign selection

Display a campaign selector.

Show:

- Campaign name.
- Campaign ID.
- Objective.
- Status.
- Budget.
- Company.
- Ad Account.

Allow:

- Existing campaign.
- New campaign.

### Ad set selection

Display:

- Ad set name.
- Budget.
- Audience.
- Placements.
- Status.

Allow:

- Existing ad set.
- New ad set.

### Ad creation

The approved creative should automatically populate the appropriate creative fields where supported.

The user should be able to modify:

- Primary text.
- Headline.
- Description.
- CTA.
- URL.
- Tracking parameters.
- Placement-specific assets.

---

# 13. TEAM MANAGEMENT

Create a centralized team management system.

### Member management

Allow administrators to:

- Add members.
- Invite members.
- Edit member profiles.
- Deactivate members.
- Assign companies.
- Assign roles.
- Assign approval responsibilities.
- View member activity.

### Member fields

- Name.
- Email.
- Profile image.
- Role.
- Status.
- Assigned companies.
- Permission level.
- Created date.

### Roles

Create default roles:

1. Super Administrator.
2. Administrator.
3. Marketing Manager.
4. Creative Manager.
5. Approver.
6. Advertiser.
7. Analyst.
8. Viewer.

Allow custom roles.

### Permissions

Create granular permission management.

Examples:

- View companies.
- Manage companies.
- View Meta accounts.
- Connect Meta accounts.
- View campaigns.
- Create campaigns.
- Edit campaigns.
- Publish campaigns.
- Manage budgets.
- Generate creatives.
- Approve creatives.
- Reject creatives.
- Assign creatives.
- Manage members.
- Manage integrations.
- View analytics.
- Export data.

Permissions must be configurable by role and company.

---

# 14. MEDIA LIBRARY

Create a centralized media library.

Organize media by:

- Company.
- Campaign.
- Creative.
- Image.
- Video.
- AI generated.
- Uploaded.
- Approved.
- Rejected.
- Published.

Allow:

- Uploading media.
- Downloading media.
- Previewing media.
- Searching.
- Filtering.
- Tagging.
- Renaming.
- Deleting.
- Versioning.
- Managing metadata.
- Connecting media to creatives.

Store media securely in cloud storage.

Use object storage such as AWS S3 or compatible services.

---

# 15. AI CREATIVE COMPLIANCE

Build an AI compliance checking system.

Before a creative is sent for approval, analyze:

- Text.
- Claims.
- Images.
- Contact details.
- CTA.
- URLs.
- Brand guidelines.
- Potential platform policy issues.

Display:

- Compliance status.
- Warnings.
- Suggestions.
- Risk indicators.
- Recommended changes.

Do not claim the AI guarantees Meta policy compliance.

Allow manual compliance review.

Support company-specific disclaimers and compliance rules.

---

# 16. AUTOMATION ENGINE

Build an automation module.

Allow users to create workflows such as:

### Workflow A: Bulk creative generation

Trigger:

User submits bulk creative request.

Actions:

- Retrieve company branding.
- Generate creatives.
- Generate multiple sizes.
- Save to company media library.
- Assign approvals.
- Notify approvers.

### Workflow B: Creative approval

Trigger:

Creative approved.

Actions:

- Update creative status.
- Notify marketing team.
- Enable ad creation workflow.

### Workflow C: Ad publishing

Trigger:

Authorized user submits publishing request.

Actions:

- Validate creative.
- Validate campaign.
- Validate permissions.
- Validate account.
- Publish ad in the appropriate state.
- Record Meta IDs.
- Notify user.

### Workflow D: Performance reporting

Trigger:

Scheduled reporting.

Actions:

- Fetch Meta metrics.
- Aggregate company metrics.
- Generate report.
- Provide AI analysis.
- Notify administrators.

### Workflow E: Performance recommendations

Trigger:

Scheduled performance analysis.

Actions:

- Fetch campaign data.
- Analyze performance.
- Generate recommendations.
- Notify marketing manager.

AI recommendations must not automatically spend money or modify campaign budgets unless an authorized user explicitly enables an approved automation.

---

# 17. DATABASE ARCHITECTURE

Design a relational database using PostgreSQL.

Use a scalable database architecture.

Suggested entities:

- Users.
- Organizations.
- Companies.
- Company_members.
- Roles.
- Permissions.
- Role_permissions.
- User_roles.
- Meta_connections.
- Meta_business_accounts.
- Meta_ad_accounts.
- Facebook_pages.
- Instagram_accounts.
- Campaigns.
- Ad_sets.
- Ads.
- Ad_creatives.
- Creative_requests.
- Creative_request_companies.
- Creative_variations.
- Creative_assets.
- Creative_versions.
- Creative_approvals.
- Approval_comments.
- Approval_assignments.
- AI_providers.
- AI_models.
- AI_api_configurations.
- AI_generation_jobs.
- Media_library.
- Notifications.
- Audit_logs.
- Automation_workflows.
- Automation_runs.
- Reporting_snapshots.
- Tracking_parameters.
- Company_brand_guidelines.

Design:

- Primary keys.
- Foreign keys.
- Relationships.
- Indexes.
- Unique constraints.
- Soft deletes where appropriate.
- Tenant isolation.
- Audit records.
- Database migrations.

Provide a detailed ER diagram.

Implement appropriate tenant isolation so that users cannot access data from unauthorized companies.

---

# 18. TECHNICAL STACK

Use a modern, maintainable stack.

Preferred stack:

Frontend:
- Next.js.
- React.
- TypeScript.
- Tailwind CSS.
- shadcn/ui.
- Responsive dashboard components.
- Charting library.

Backend:
- Next.js server-side API or a separate modular backend.
- TypeScript.
- REST API initially.
- Background processing.

Database:
- PostgreSQL.
- Supabase or managed PostgreSQL.
- Prisma or Drizzle ORM.

Authentication:
- Secure authentication.
- Role-based access.
- Company-based access.
- Session management.

Storage:
- S3-compatible object storage or Supabase Storage.

Background jobs:
- Redis-based queue or managed job queue.
- Retry handling.
- Job status tracking.

Integrations:
- Meta Marketing API.
- OpenAI API.
- Anthropic API.
- Google Gemini API.
- Additional AI providers through modular adapters.

Deployment:
- Vercel or suitable cloud hosting for application.
- Managed database.
- Cloud object storage.
- Background worker infrastructure.

You may recommend changes to this stack if there is a better architecture for scalability, reliability, security or cost.

---

# 19. API ARCHITECTURE

Create modular API endpoints.

Examples:

Companies:
- GET /api/companies
- POST /api/companies
- GET /api/companies/:id
- PATCH /api/companies/:id
- DELETE /api/companies/:id

Meta:
- GET /api/meta/accounts
- POST /api/meta/connect
- GET /api/meta/campaigns
- POST /api/meta/campaigns
- PATCH /api/meta/campaigns/:id
- GET /api/meta/adsets
- POST /api/meta/adsets
- GET /api/meta/ads
- POST /api/meta/ads
- POST /api/meta/publish

Creative generation:
- POST /api/creative-requests
- GET /api/creative-requests
- GET /api/creative-requests/:id
- POST /api/creative-requests/:id/generate
- POST /api/creative-requests/:id/retry

Approval:
- GET /api/approvals
- POST /api/approvals/:id/approve
- POST /api/approvals/:id/reject
- POST /api/approvals/:id/request-revision

AI:
- GET /api/ai/providers
- POST /api/ai/providers
- POST /api/ai/generate-text
- POST /api/ai/generate-image
- POST /api/ai/generate-video
- POST /api/ai/analyze-creative

Analytics:
- GET /api/analytics/company
- GET /api/analytics/campaign
- GET /api/analytics/creative
- GET /api/analytics/consolidated

Members:
- GET /api/members
- POST /api/members
- PATCH /api/members/:id
- POST /api/members/assign-company

Implement proper validation, authentication, authorization, rate limits, logging and error handling.

---

# 20. SECURITY REQUIREMENTS

Implement:

- Secure authentication.
- Role-based permissions.
- Company-level access control.
- Tenant isolation.
- Secure OAuth.
- Encrypted token storage.
- Encryption for API credentials.
- Environment variables.
- Secret management.
- CSRF protection where applicable.
- Input validation.
- Output sanitization.
- API rate limiting.
- Audit logging.
- Secure file uploads.
- File type validation.
- File size restrictions.
- SQL injection prevention.
- XSS protection.
- Secure session handling.
- Error monitoring.
- Backup strategy.

Never expose Meta access tokens or AI provider API keys to the browser.

All privileged API operations must run server-side.

---

# 21. AUDIT LOGS

Record:

- User.
- Company.
- Action.
- Entity.
- Entity ID.
- Previous value where appropriate.
- New value where appropriate.
- Timestamp.
- IP address where appropriate.
- Action status.

Audit:

- Campaign changes.
- Budget changes.
- Publishing.
- Pausing ads.
- Creative approvals.
- Creative rejections.
- Member changes.
- Company changes.
- Integration changes.
- API connections.
- Automation changes.

---

# 22. OVERVIEW DASHBOARD

Build the primary administrator dashboard.

Display:

### Consolidated metrics

- Total companies.
- Connected Meta accounts.
- Total campaigns.
- Active campaigns.
- Total spend.
- Impressions.
- Leads.
- Cost per lead.
- Pending creative approvals.
- Generated creatives.
- Published ads.

### Dashboard sections

- Company performance.
- Campaign performance.
- Spend trends.
- Leads trends.
- Top creatives.
- Pending approvals.
- Recent activity.
- AI recommendations.
- Integration health.
- Generation queue.

Allow date filtering.

Allow company filtering.

---

# 23. UI/UX REQUIREMENTS

Build a polished enterprise-level interface.

The interface should be simple enough for team members and powerful enough for administrators.

### Design principles

- Clean.
- Modern.
- Professional.
- Responsive.
- Fast.
- Easy to navigate.
- Data-focused.
- Minimal clutter.

### Creative Studio UI

Use a layout with:

Left panel:
- Prompt.
- Company selection.
- AI provider.
- Model.
- Format.
- Dimensions.
- Number of variations.
- Style.
- Generation options.

Main panel:
- Creative previews.
- Generation status.
- Creative variations.
- Editing options.

Right panel:
- Company brand information.
- Creative details.
- AI recommendations.
- Compliance warnings.

### Approval UI

Use:

- Creative preview.
- Approval actions.
- Comments.
- Version history.
- Reviewer information.
- Status indicators.

### Campaign UI

Use:

- Data tables.
- Filters.
- Metrics.
- Campaign actions.
- Performance charts.

---

# 24. DEVELOPMENT PHASES

Develop the project in phases.

Do not attempt to implement everything in a single uncontrolled code generation step.

## Phase 1: Architecture and foundation

- Project setup.
- Frontend architecture.
- Database.
- Authentication.
- Tenant isolation.
- Roles and permissions.
- Company management.
- Team management.
- Application navigation.
- Dashboard framework.

## Phase 2: Meta integration

- Meta OAuth.
- Meta Business connections.
- Ad Account connections.
- Campaign retrieval.
- Ad set retrieval.
- Ads retrieval.
- Reporting.
- Campaign creation.
- Ad creation.
- Publishing.
- Preview.
- API error handling.

## Phase 3: AI integration

- AI provider management.
- OpenAI integration.
- Anthropic integration.
- Gemini integration.
- Provider configuration.
- AI text generation.
- Prompt enhancement.
- AI creative analysis.

## Phase 4: Creative Studio

- Bulk company selection.
- Creative request management.
- Prompt management.
- AI creative generation.
- Multiple variations.
- Creative dimensions.
- Company-specific branding.
- Generation queue.
- Media storage.

## Phase 5: Approval workflow

- Approval dashboard.
- Member assignment.
- Company assignment.
- Comments.
- Approval.
- Rejection.
- Revision requests.
- Notifications.
- Version tracking.

## Phase 6: Advertising workflow

- Approved creative selection.
- Campaign selection.
- Campaign creation.
- Ad set selection.
- Ad set creation.
- Ad creation.
- Preview.
- Validation.
- Publishing.

## Phase 7: Analytics

- Company analytics.
- Campaign analytics.
- Creative analytics.
- Consolidated reporting.
- AI analytics.
- Reporting exports.

## Phase 8: Automation

- Workflow engine.
- Scheduled reporting.
- Performance recommendations.
- Notifications.
- Automation history.

## Phase 9: Security and deployment

- Security review.
- Performance optimization.
- Testing.
- Error monitoring.
- Production deployment.
- Backup.
- Documentation.

---

# 25. DEVELOPMENT RULES

Follow these rules throughout development.

1. Build actual functional features, not static mockups.
2. Do not use fake data in production functionality.
3. Use mock data only in demo mode and clearly label it.
4. Do not hardcode company data.
5. Do not hardcode Meta account IDs.
6. Do not hardcode API credentials.
7. Use modular architecture.
8. Build reusable UI components.
9. Use proper database relationships.
10. Use background jobs for long-running AI generation.
11. Maintain generation job status.
12. Maintain approval history.
13. Maintain audit logs.
14. Build company-based access controls.
15. Use server-side API integrations.
16. Handle failures and retries.
17. Implement proper validation.
18. Ensure mobile responsiveness.
19. Document all environment variables.
20. Document API integrations.
21. Document database migrations.
22. Provide installation instructions.
23. Provide deployment instructions.
24. Use supported Meta Marketing API capabilities.
25. Do not bypass Meta authorization or review requirements.
26. Never publish ads without explicit confirmation.
27. Do not expose secrets to the frontend.
28. Do not assume every Meta Ads Manager feature is available through the API.
29. If an API feature is unavailable, clearly document the limitation and offer a suitable alternative.
30. Maintain a development checklist.

---

# 26. FIRST TASK

Before writing the entire application, complete the following:

1. Review the project requirements.
2. Propose the final technical architecture.
3. Identify integration limitations.
4. Design the database schema.
5. Create the entity relationship diagram.
6. Design the complete application navigation.
7. Design the dashboard UI.
8. Design the company management UI.
9. Design the Meta Ads module.
10. Design the AI Creative Studio.
11. Design the approval workflow.
12. Design the publishing workflow.
13. Define the API structure.
14. Define the security architecture.
15. Create a detailed implementation roadmap.
16. Create a development task list.
17. Identify required API credentials and setup.
18. Estimate infrastructure and operating costs.
19. Define testing requirements.
20. Define the deployment architecture.

After presenting this plan, begin Phase 1 development.

Do not stop at architecture documentation. Continue with implementation, creating the actual project files, database migrations, components, API endpoints and working modules.

If you encounter a missing credential or external API approval requirement, build the relevant module and connection interface, then continue developing other components without waiting.

Maintain a development progress checklist and update it as features are implemented.

The final application should be a centralized platform for managing advertising, AI creative generation, creative approval and ad publishing across multiple companies, with a scalable architecture that can expand in the future.
