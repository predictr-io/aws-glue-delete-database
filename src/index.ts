import * as core from '@actions/core';
import { GlueClient, DeleteDatabaseCommand, GetDatabaseCommand, GetTablesCommand, DeleteTableCommand } from '@aws-sdk/client-glue';

/**
 * Delete all tables in a database
 * @param glueClient - Glue client instance
 * @param databaseName - Name of the database
 * @param catalogId - Optional catalog ID
 * @returns Number of tables deleted
 */
async function deleteAllTables(
  glueClient: GlueClient,
  databaseName: string,
  catalogId?: string
): Promise<number> {
  core.info(`Fetching tables in database ${databaseName}...`);

  let tablesDeleted = 0;
  let nextToken: string | undefined;

  do {
    const getTablesResponse = await glueClient.send(new GetTablesCommand({
      CatalogId: catalogId,
      DatabaseName: databaseName,
      NextToken: nextToken,
    }));

    const tables = getTablesResponse.TableList || [];

    if (tables.length === 0) {
      core.info('No tables found in database');
      break;
    }

    core.info(`Found ${tables.length} table(s) to delete`);

    for (const table of tables) {
      if (table.Name) {
        core.info(`Deleting table: ${table.Name}`);
        await glueClient.send(new DeleteTableCommand({
          CatalogId: catalogId,
          DatabaseName: databaseName,
          Name: table.Name,
        }));
        tablesDeleted++;
        core.info(`✓ Table ${table.Name} deleted`);
      }
    }

    nextToken = getTablesResponse.NextToken;
  } while (nextToken);

  core.info(`Total tables deleted: ${tablesDeleted}`);
  return tablesDeleted;
}

/**
 * Wait for database to be deleted by polling GetDatabase
 * @param glueClient - Glue client instance
 * @param databaseName - Name of the database to check
 * @param catalogId - Optional catalog ID
 * @param maxAttempts - Maximum number of polling attempts (default: 10)
 * @param delayMs - Delay between attempts in milliseconds (default: 1000)
 */
async function waitForDatabaseDeleted(
  glueClient: GlueClient,
  databaseName: string,
  catalogId?: string,
  maxAttempts = 10,
  delayMs = 1000
): Promise<void> {
  core.info('Verifying database is deleted...');

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await glueClient.send(new GetDatabaseCommand({
        CatalogId: catalogId,
        Name: databaseName,
      }));

      // Database still exists
      if (attempt < maxAttempts) {
        core.info(`Database still exists (attempt ${attempt}/${maxAttempts}), waiting ${delayMs}ms...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      } else {
        throw new Error(`Database ${databaseName} was deleted but still appears to exist after ${maxAttempts} attempts`);
      }
    } catch (error: any) {
      if (error.name === 'EntityNotFoundException') {
        core.info(`✓ Database verified deleted after ${attempt} attempt(s)`);
        return;
      } else if (error.message?.includes('still appears to exist')) {
        // Re-throw our timeout error
        throw error;
      } else {
        // Unexpected error
        throw error;
      }
    }
  }
}

/**
 * Main action entry point
 * Deletes an AWS Glue Data Catalog database with optional cascade delete
 */
async function run(): Promise<void> {
  try {
    // Get inputs
    const databaseName = core.getInput('database-name', { required: true });
    const catalogId = core.getInput('catalog-id') || undefined;
    const cascade = core.getInput('cascade') === 'true';

    core.info(`Deleting Glue database: ${databaseName}`);
    core.info(`Cascade delete: ${cascade}`);

    // Create Glue client
    const glueClient = new GlueClient({});

    // Check if database exists
    try {
      core.info('Checking if database exists...');
      await glueClient.send(new GetDatabaseCommand({
        CatalogId: catalogId,
        Name: databaseName,
      }));
      core.info('Database exists, proceeding with deletion');
    } catch (error: any) {
      if (error.name === 'EntityNotFoundException') {
        core.warning(`Database ${databaseName} does not exist - nothing to delete`);
        core.setOutput('database-name', databaseName);
        core.setOutput('tables-deleted', '0');
        return;
      } else {
        throw error;
      }
    }

    let tablesDeleted = 0;

    // Delete tables if cascade is enabled
    if (cascade) {
      core.info('Cascade delete enabled - deleting all tables first');
      tablesDeleted = await deleteAllTables(glueClient, databaseName, catalogId);
    }

    // Delete the database
    core.info('Deleting database...');
    await glueClient.send(new DeleteDatabaseCommand({
      CatalogId: catalogId,
      Name: databaseName,
    }));
    core.info('Database deleted successfully');

    // Wait for database to be deleted
    await waitForDatabaseDeleted(glueClient, databaseName, catalogId);

    // Set outputs
    core.setOutput('database-name', databaseName);
    core.setOutput('tables-deleted', tablesDeleted.toString());

    core.info(`✓ Action completed successfully - database ${databaseName} deleted (${tablesDeleted} table(s) removed)`);
  } catch (error) {
    // Provide comprehensive error information
    core.error('Action failed with error:');

    if (error instanceof Error) {
      core.error(`Error: ${error.message}`);

      if (error.stack) {
        core.error('Stack trace:');
        core.error(error.stack);
      }

      // Check for AWS SDK specific errors
      if ('Code' in error || '$metadata' in error) {
        core.error('AWS SDK Error Details:');
        const awsError = error as any;

        if (awsError.Code) {
          core.error(`  Error Code: ${awsError.Code}`);
        }
        if (awsError.$metadata) {
          core.error(`  HTTP Status: ${awsError.$metadata.httpStatusCode}`);
          core.error(`  Request ID: ${awsError.$metadata.requestId}`);
        }
        if (awsError.message) {
          core.error(`  Message: ${awsError.message}`);
        }
      }

      core.setFailed(`Action failed: ${error.message}`);
    } else {
      core.error(`Unknown error type: ${typeof error}`);
      core.error(`Error value: ${JSON.stringify(error, null, 2)}`);
      core.setFailed('An unknown error occurred - check logs for details');
    }
  }
}

// Run the action
run();
