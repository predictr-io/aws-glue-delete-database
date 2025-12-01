# AWS Glue Delete Database Action

GitHub Action to delete AWS Glue Data Catalog databases with optional cascade delete of all tables.

## Features

- Delete Glue databases
- Optional cascade delete (removes all tables first)
- Automatic verification that database is deleted
- Gracefully handles non-existent databases
- Support for cross-account catalog access
- Comprehensive error reporting

## Usage

### Basic Usage

```yaml
- name: Delete Glue database
  uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'my_database'
```

### With Cascade Delete

```yaml
- name: Delete database and all tables
  uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'my_database'
    cascade: true
```

### Cross-Account Database

```yaml
- name: Delete database in another account
  uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'shared_database'
    catalog-id: '987654321098'
```

## Authentication

This action requires AWS credentials to be configured. Use the official AWS configure credentials action:

```yaml
- uses: aws-actions/configure-aws-credentials@v4
  with:
    role-to-assume: arn:aws:iam::123456789012:role/GitHubActionsRole
    aws-region: us-east-1

- uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'my_database'
    cascade: true
```

## Inputs

| Input | Required | Default | Description |
|-------|----------|---------|-------------|
| `database-name` | Yes | - | Name of the Glue database to delete |
| `catalog-id` | No | current account | AWS account ID for cross-account access |
| `cascade` | No | false | If true, delete all tables in the database first |

## Outputs

| Output | Description |
|--------|-------------|
| `database-name` | Name of the deleted database |
| `tables-deleted` | Number of tables deleted (when cascade=true) |

## Cascade Delete Behavior

When `cascade: true`:
1. Action fetches all tables in the database (handles pagination)
2. Deletes each table individually
3. Logs progress for each table deletion
4. Then deletes the empty database
5. Verifies database is deleted

When `cascade: false` (default):
- Attempts to delete the database directly
- **Will fail if database contains tables** (AWS Glue requirement)
- Use this only for databases you know are empty

## Examples

### Complete Workflow

```yaml
name: Cleanup Glue Database
on:
  workflow_dispatch:
    inputs:
      database_name:
        description: 'Database to delete'
        required: true

jobs:
  delete-database:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
      contents: read

    steps:
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::123456789012:role/GitHubActionsRole
          aws-region: us-east-1

      - name: Delete Glue database
        uses: predictr-io/aws-glue-delete-database@v0
        with:
          database-name: ${{ github.event.inputs.database_name }}
          cascade: true
        id: delete-db

      - name: Report deletion
        run: |
          echo "Database: ${{ steps.delete-db.outputs.database-name }}"
          echo "Tables deleted: ${{ steps.delete-db.outputs.tables-deleted }}"
```

### Cleanup Test Environments

```yaml
- name: Delete test databases
  uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'test_${{ github.run_id }}'
    cascade: true
```

### Safe Delete (Empty Database Only)

```yaml
- name: Delete empty database
  uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'empty_database'
    cascade: false
```

### Conditional Cleanup on PR Close

```yaml
name: Cleanup on PR Close
on:
  pull_request:
    types: [closed]

jobs:
  cleanup:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
      contents: read

    steps:
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::123456789012:role/GitHubActionsRole
          aws-region: us-east-1

      - name: Delete PR-specific database
        uses: predictr-io/aws-glue-delete-database@v0
        with:
          database-name: 'pr_${{ github.event.pull_request.number }}'
          cascade: true
```

## IAM Permissions

The AWS credentials used by this action need the following IAM permissions:

### Basic Delete (cascade=false)
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "glue:DeleteDatabase",
        "glue:GetDatabase"
      ],
      "Resource": [
        "arn:aws:glue:*:*:catalog",
        "arn:aws:glue:*:*:database/*"
      ]
    }
  ]
}
```

### Cascade Delete (cascade=true)
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "glue:DeleteDatabase",
        "glue:GetDatabase",
        "glue:GetTables",
        "glue:DeleteTable"
      ],
      "Resource": [
        "arn:aws:glue:*:*:catalog",
        "arn:aws:glue:*:*:database/*",
        "arn:aws:glue:*:*:table/*/*"
      ]
    }
  ]
}
```

## Error Handling

### Non-existent Database
If the database doesn't exist, the action will:
- Log a warning: "Database X does not exist - nothing to delete"
- Exit successfully (not an error)
- Set outputs with 0 tables deleted

### Database Contains Tables (cascade=false)
If the database contains tables and `cascade: false`:
- Action will fail with AWS error
- Error message will indicate database is not empty
- Use `cascade: true` to delete tables first

### Permission Errors
If credentials lack necessary permissions:
- Action will fail with AWS SDK error
- Error details include HTTP status and error code
- Check IAM permissions match requirements above

## Common Use Cases

### 1. Cleanup Test Data

```yaml
- uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'integration_tests'
    cascade: true
```

### 2. Environment Teardown

```yaml
- uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'ephemeral_${{ github.sha }}'
    cascade: true
```

### 3. Conditional Cleanup

```yaml
- name: Cleanup on failure
  if: failure()
  uses: predictr-io/aws-glue-delete-database@v0
  with:
    database-name: 'temp_database'
    cascade: true
```

## Verification

After deletion, the action polls `GetDatabase` to verify the database no longer exists:
- Max 10 attempts with 1s delay
- Logs verification progress
- Ensures eventual consistency is handled

## License

MIT
