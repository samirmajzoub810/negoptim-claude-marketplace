# negOptim Claude Code marketplace (private)

Internal Claude Code plugin marketplace for ULiT. It contains one plugin, **negoptim-standards**: the negOptim Salesforce coding standard approved by the Senior Tech Lead, as 7 skills, a standards checker, a deploy gate and a CI template.

## Install (each developer, once)
```bash
claude plugin marketplace add samirmajzoub810/negoptim-claude-marketplace
claude plugin install negoptim-standards@negoptim
```
Restart Claude Code, then check `/skills` (seven `negoptim-*` skills) and `/hooks`. Updates: `claude plugin marketplace update negoptim`.
Requirements: access to this private repository (GitHub login with git credentials), Node.js 18+.

Full documentation: [plugins/negoptim-standards/README.md](plugins/negoptim-standards/README.md).
