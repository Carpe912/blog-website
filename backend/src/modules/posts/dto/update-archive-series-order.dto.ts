import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { CATALOG_NAME_MAX_LENGTH } from '../article-catalog';

const SERIES_PREFIX = 'series:';

export class UpdateArchiveSeriesOrderDto {
  @IsArray()
  @ArrayMaxSize(4000)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(/^series:[^\s\u0000]+(?: [^\s\u0000]+)*$/u, { each: true })
  @MaxLength(SERIES_PREFIX.length + CATALOG_NAME_MAX_LENGTH, { each: true })
  keys: string[];

  @IsInt()
  @Min(0)
  @Max(2147483646)
  revision: number;
}
