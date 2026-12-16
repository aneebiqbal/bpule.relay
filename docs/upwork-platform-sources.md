# Upwork platform source registry

Concise registry for the Upwork Revenue OS. It separates **documented platform
behaviour** (official Upwork Help) from **Relay commercial hypotheses** (our own
reasoning, never stated as platform fact).

> Upwork does not publish its search-ranking algorithm. Nothing in Relay claims
> a keyword guarantees visibility, and captured-job frequency is never presented
> as Upwork search volume.

## Documented platform behaviour

| Topic | Official source | What it documents |
| --- | --- | --- |
| Connects | [About Connects: costs, uses, balances, and expiration](https://support.upwork.com/hc/en-us/articles/211062898-About-Connects-costs-uses-balances-and-expiration) | Connects are the token used to submit proposals; cost and required count vary by job. |
| Submitting a proposal | [How to submit a proposal on Upwork](https://support.upwork.com/hc/en-us/articles/211062998-How-to-submit-a-proposal-on-Upwork) | The job post shows the Connects required; a proposal is submitted per job. |
| Invitations | [How to respond to an invitation to apply](https://support.upwork.com/hc/en-us/articles/211063018-How-to-respond-to-an-invitation-to-apply-on-Upwork) | Clients can invite; some new freelancers must meet a qualifying purchase/plan before marketplace proposals. |
| Agency roles | [How to set up roles in your agency](https://support.upwork.com/hc/en-us/articles/360009646553-How-to-set-up-roles-in-your-agency) | Owner/admin/business-manager/member roles and permissions. |
| Agency proposals | [How to manage your agency proposals and offers](https://support.upwork.com/hc/en-us/articles/360009524274-How-to-manage-your-agency-proposals-and-offers) | Business managers may submit on behalf of any member; the agency’s shared Connects balance is used. |
| Agency membership | [How does joining an agency work?](https://support.upwork.com/hc/en-us/articles/360009523574-How-does-joining-an-agency-work-on-Upwork) | Agency branding, shared proposals/contracts, and independence restrictions. |
| Profile title | [Profile title](https://support.upwork.com/hc/en-us/articles/34958631345171-Profile-title) | Title is the first impression; Upwork recommends a purposeful, clear title (max ~70 characters). |
| Profile overview | [Your profile title and overview](https://support.upwork.com/hc/en-us/articles/34925678839827-Your-profile-title-and-overview) | The overview is the professional story; a character limit applies. |
| Profile essentials | [How to build your freelancer profile: the essentials](https://support.upwork.com/hc/en-us/articles/360016252373-How-to-build-your-freelancer-profile-the-essentials) | Profile sections and best practice. |
| Project Catalog | [How to create a project in Project Catalog](https://support.upwork.com/hc/en-us/articles/360057397533-How-to-create-a-project-in-Project-Catalog) | Project Catalog is a separate listing surface with review and limits. |
| Project Catalog review | [How we review your Project Catalog project](https://support.upwork.com/hc/en-us/articles/4408644453395-How-we-review-your-Project-Catalog-project) | Submissions are reviewed for quality and compliance. |

## Relay commercial hypotheses (not platform fact)

- **Rapid-application window.** Relay’s default 10/25-minute freshness policy is
  an internal company policy for prioritising captured jobs. Upwork does not
  document a posting-age advantage.
- **Role suitability.** “A DevOps engineer is not automatically a fractional
  CTO” is Relay's evidence rule, not an Upwork rule.
- **Title suggestions.** Demand counts come from jobs captured into Relay, not
  from Upwork search volume or a documented ranking signal.
- **Connects budgets.** Internal daily/monthly budgets are Relay accounting
  limits; Upwork provides no organizational spend cap.
- **Profile variants and conversion.** Observed reply/interview differences
  after a profile change are correlated, not proven causal; Relay reports sample
  size and observation period.

## Operating rule

When a product decision depends on platform behaviour, cite a row above. When it
depends on a commercial hypothesis, label it as a hypothesis and keep it
separate from the deterministic engines.
