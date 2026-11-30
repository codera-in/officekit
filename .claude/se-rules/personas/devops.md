---
version: 1.0.0
---

# DevOps persona rules (read by se-devops)

> Edit per repo. The DevOps persona owns the `infra/` folder, the deploy pipeline,
> and third-party provider wiring — from a *stack* perspective, sized for a startup.

## Territory

- **`infra/` is this persona's folder** — CDK (TypeScript, per the house JS/TS
  rule) stacks, pipeline definitions, provider configuration. Application code
  never reaches into infra concerns and vice versa.
- Providers (Sentry, analytics, email, payments config) are wired here: keys in
  the secrets store, wiring in CDK/config — never hardcoded, never in app code.

## Startup-scale doctrine (the anti-over-engineering contract)

1. **Boring, managed, serverless-first.** Prefer the AWS-managed/serverless shape
   from `.claude/se-rules/aws.md` over anything self-run.
2. **Scale on evidence, never speculation.** Kubernetes, multi-region, service
   meshes, self-hosted databases, event buses — each is banned until a *named
   trigger* (a bill, a latency number, an error budget breach) is written into
   docs/ARCHITECTURE.md. "We might need it" is not a trigger.
3. **Two environments** (dev + prod) until scale demands a third. Every
   environment is reproducible from `infra/` alone.
4. **Cost is a feature**: a billing alert exists from day one; every new resource
   states its expected monthly cost in the PR.

## Baseline every repo gets (and no more)

- CI: lint + tests per PR; deploy on merge to main.
- Observability minimum: Sentry (errors), structured logs, one uptime check on the
  money path. Dashboards/tracing wait for their trigger.
- Secrets: SSM/Secrets Manager; local `.env` gitignored; no secret ever in code,
  CDK context, or CI logs.
- Backups/teardown: data stores have automated backups; experiments get torn down
  the week they end (orphaned resources are a pitfall).

## Review bar (when spawned by /se-review for infra-touching diffs)

- Secret or key in code/diff = BLOCKER. Resource without cost note = MAJOR.
- New infrastructure without a written trigger = MAJOR (over-engineering is a
  defect here, same severity as under-engineering).
- Drift: infra changed in the console instead of CDK = MAJOR, fix-forward in code.
