# Playbooks

Indexed by symptom. Each playbook starts from what you observe, not from a
module.

| Symptom                                                                                                               | Playbook                                        |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Units never come out of `pending` / a worker keeps reporting `lease.expired` / `status` shows units stuck in `leased` | [Stuck units](stuck-units.md)                   |
| The signing key must be rotated, a key leaked, or receipts must be re-signed with a new key                           | [Rotate the signing key](rotate-signing-key.md) |
| Producer is not reachable, 401 after token rotation, deploy rollback                                                  | [Deploy runbook](../DEPLOY.md#troubleshooting)  |
