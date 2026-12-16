import { Global, Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';
import { TemporalService } from 'nestjs-temporal-core';
import { Connection } from '@temporalio/client';

// Created by temporalio/auto-setup and unused by Postiz. With SQL visibility
// (Postgres) Temporal allows only 3 custom Text attributes per namespace, so
// these two must go before Postiz can add its own two Text attributes.
const UNUSED_DEFAULT_TEXT_ATTRIBUTES = ['CustomStringField', 'CustomTextField'];

@Injectable()
export class TemporalRegister implements OnModuleInit {
  private readonly _logger = new Logger(TemporalRegister.name);

  constructor(private _client: TemporalService) {}

  async onModuleInit(): Promise<void> {
    if (process.env.TEMPORAL_TLS === 'true') {
      return;
    }
    const connection = this._client?.client?.getRawClient()
      ?.connection as Connection;
    const namespace = process.env.TEMPORAL_NAMESPACE || 'default';

    const { customAttributes } =
      await connection.operatorService.listSearchAttributes({ namespace });

    const neededAttribute = ['organizationId', 'postId'];
    const missingAttributes = neededAttribute.filter(
      (attr) => !customAttributes[attr]
    );

    if (missingAttributes.length === 0) {
      return;
    }

    const add = () =>
      connection.operatorService.addSearchAttributes({
        namespace,
        searchAttributes: missingAttributes.reduce((all, current) => {
          // @ts-ignore
          all[current] = 1;
          return all;
        }, {}),
      });

    try {
      await add();
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      const textLimitReached =
        message.includes('cannot have more than') && message.includes('Text');
      const removable = UNUSED_DEFAULT_TEXT_ATTRIBUTES.filter(
        (attr) => customAttributes[attr]
      );

      if (!textLimitReached || removable.length === 0) {
        throw err;
      }

      this._logger.warn(
        `Temporal Text search attribute limit reached; removing unused defaults: ${removable.join(
          ', '
        )}`
      );
      await connection.operatorService.removeSearchAttributes({
        namespace,
        searchAttributes: removable,
      });
      await add();
    }
  }
}

@Global()
@Module({
  imports: [],
  controllers: [],
  providers: [TemporalRegister],
  get exports() {
    return this.providers;
  },
})
export class TemporalRegisterMissingSearchAttributesModule {}
