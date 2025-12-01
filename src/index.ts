import * as core from '@actions/core';
import { GlueClient, DeleteDatabaseCommand, GetDatabaseCommand, GetTablesCommand } from '@aws-sdk/client-glue';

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
        core.setOutput('had-tables', 'false');
        return;
      } else {
        throw error;
      }
    }

    // Check if database contains tables
    core.info('Checking for tables in database...');
    const getTablesResponse = await glueClient.send(new GetTablesCommand({
      CatalogId: catalogId,
      DatabaseName: databaseName,
      MaxResults: 1, // We only need to know if tables exist
    }));

    const tableCount = getTablesResponse.TableList?.length ?? 0;
    const hasTable = tableCount > 0;

    if (hasTable && !cascade) {
      throw new Error(
        `Database ${databaseName} contains tables. ` +
        `Set cascade: true to allow deletion, or manually delete tables first. ` +
        `This safety check prevents accidental data loss.`
      );
    }

    if (hasTable) {
      core.info(`Database contains tables - cascade delete enabled, AWS will clean up tables asynchronously`);
    } else {
      core.info('Database is empty (no tables)');
    }

    // Delete the database (AWS will clean up tables asynchronously if cascade=true)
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
    core.setOutput('had-tables', hasTable.toString());

    const statusMsg = hasTable
      ? `database ${databaseName} deleted (tables will be cleaned up by AWS asynchronously)`
      : `database ${databaseName} deleted (was empty)`;
    core.info(`✓ Action completed successfully - ${statusMsg}`);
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
