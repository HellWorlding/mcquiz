
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "access": {
          Tables: {
            "profiles": {
                  Row: {
                    "ai_limit": number | null,"created_at": string,"display_name": string | null,"email": string | null,"id": string,"is_admin": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_limit"?: number | null,"created_at"?: string,"display_name"?: string | null,"email"?: string | null,"id": string,"is_admin"?: boolean
                  }
                  Update: {
                    "ai_limit"?: number | null,"created_at"?: string,"display_name"?: string | null,"email"?: string | null,"id"?: string,"is_admin"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"subject_members": {
                  Row: {
                    "created_at": string,"subject_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"subject_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"subject_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "subject_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "admin_manageable_subject_ids":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"can_read_subject":
{ Args: { "sid": string }; Returns: boolean
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"readable_subject_ids":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"authoring": {
          Tables: {
            "concepts": {
                  Row: {
                    "chunk_ids": (string)[],"created_at": string,"difficulty_slots": NonNullable<Json>,"excluded": boolean,"heading_paths": NonNullable<Json>,"id": string,"job_id": string,"target_count": number,"title": string,"unit_id": string | null,"weight": number
                  }
                  ComputedFields: never
                  Insert: {
                    "chunk_ids"?: (string)[],"created_at"?: string,"difficulty_slots"?: NonNullable<Json>,"excluded"?: boolean,"heading_paths"?: NonNullable<Json>,"id"?: string,"job_id": string,"target_count"?: number,"title": string,"unit_id"?: string | null,"weight"?: number
                  }
                  Update: {
                    "chunk_ids"?: (string)[],"created_at"?: string,"difficulty_slots"?: NonNullable<Json>,"excluded"?: boolean,"heading_paths"?: NonNullable<Json>,"id"?: string,"job_id"?: string,"target_count"?: number,"title"?: string,"unit_id"?: string | null,"weight"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "concepts_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"cost_ledger": {
                  Row: {
                    "amount_usd": number,"attempt": number,"created_at": string,"id": string,"input_tokens": number | null,"job_id": string,"model": string | null,"output_tokens": number | null,"owner_id": string,"seq": number,"state": string,"step": string,"unit_input_usd_per_1m": number | null,"unit_output_usd_per_1m": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_usd": number,"attempt": number,"created_at"?: string,"id"?: string,"input_tokens"?: number | null,"job_id": string,"model"?: string | null,"output_tokens"?: number | null,"owner_id": string,"seq": number,"state": string,"step": string,"unit_input_usd_per_1m"?: number | null,"unit_output_usd_per_1m"?: number | null
                  }
                  Update: {
                    "amount_usd"?: number,"attempt"?: number,"created_at"?: string,"id"?: string,"input_tokens"?: number | null,"job_id"?: string,"model"?: string | null,"output_tokens"?: number | null,"owner_id"?: string,"seq"?: number,"state"?: string,"step"?: string,"unit_input_usd_per_1m"?: number | null,"unit_output_usd_per_1m"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cost_ledger_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"job_items": {
                  Row: {
                    "attempt": number,"created_at": string,"id": string,"job_id": string,"parent_question_id": string | null,"question_id": string | null,"reason_code": string | null,"slot": number,"updated_at": string,"verdict": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"created_at"?: string,"id"?: string,"job_id": string,"parent_question_id"?: string | null,"question_id"?: string | null,"reason_code"?: string | null,"slot": number,"updated_at"?: string,"verdict"?: string
                  }
                  Update: {
                    "attempt"?: number,"created_at"?: string,"id"?: string,"job_id"?: string,"parent_question_id"?: string | null,"question_id"?: string | null,"reason_code"?: string | null,"slot"?: number,"updated_at"?: string,"verdict"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "job_items_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"job_steps": {
                  Row: {
                    "attempt": number,"concept_id": string | null,"created_at": string,"error": string | null,"finished_at": string | null,"id": string,"job_id": string,"kind": string,"lease_until": string | null,"leased_by": string | null,"log": Json | null,"not_before": string,"started_at": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"concept_id"?: string | null,"created_at"?: string,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id": string,"kind": string,"lease_until"?: string | null,"leased_by"?: string | null,"log"?: Json | null,"not_before"?: string,"started_at"?: string | null,"status"?: string
                  }
                  Update: {
                    "attempt"?: number,"concept_id"?: string | null,"created_at"?: string,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"job_id"?: string,"kind"?: string,"lease_until"?: string | null,"leased_by"?: string | null,"log"?: Json | null,"not_before"?: string,"started_at"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "job_steps_concept_id_fkey"
      columns: ["concept_id"]
isOneToOne: false
      referencedRelation: "concepts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "job_steps_job_id_fkey"
      columns: ["job_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"jobs": {
                  Row: {
                    "created_at": string,"error_code": string | null,"estimated_usd": number,"final_usd": number | null,"finished_at": string | null,"gen_model": string,"id": string,"idempotency_key": string,"judge_model": string,"kind": string,"owner_id": string,"params": NonNullable<Json>,"parent_job_id": string | null,"prompt_version": string,"reserved_usd": number,"started_at": string | null,"status": string,"subject_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"error_code"?: string | null,"estimated_usd"?: number,"final_usd"?: number | null,"finished_at"?: string | null,"gen_model": string,"id"?: string,"idempotency_key": string,"judge_model": string,"kind": string,"owner_id": string,"params"?: NonNullable<Json>,"parent_job_id"?: string | null,"prompt_version": string,"reserved_usd"?: number,"started_at"?: string | null,"status"?: string,"subject_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"error_code"?: string | null,"estimated_usd"?: number,"final_usd"?: number | null,"finished_at"?: string | null,"gen_model"?: string,"id"?: string,"idempotency_key"?: string,"judge_model"?: string,"kind"?: string,"owner_id"?: string,"params"?: NonNullable<Json>,"parent_job_id"?: string | null,"prompt_version"?: string,"reserved_usd"?: number,"started_at"?: string | null,"status"?: string,"subject_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "jobs_parent_job_id_fkey"
      columns: ["parent_job_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id"]
    }
                  ]
                },"publish_requests": {
                  Row: {
                    "content_hash": string | null,"id": string,"owner_id": string,"published_set_id": string | null,"question_ids": (string)[] | null,"reason": string | null,"requested_at": string,"reviewed_at": string | null,"reviewed_by": string | null,"set_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content_hash"?: string | null,"id"?: string,"owner_id": string,"published_set_id"?: string | null,"question_ids"?: (string)[] | null,"reason"?: string | null,"requested_at"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"set_id": string,"status"?: string
                  }
                  Update: {
                    "content_hash"?: string | null,"id"?: string,"owner_id"?: string,"published_set_id"?: string | null,"question_ids"?: (string)[] | null,"reason"?: string | null,"requested_at"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"set_id"?: string,"status"?: string
                  }
                  Relationships: [
                    
                  ]
                },"settings": {
                  Row: {
                    "admin_month_cap_usd": number,"daily_upload_cap": number,"daily_variant_cap": number,"global_month_cap_usd": number,"singleton": boolean,"step_budget_sec": number,"stop_switch": boolean,"updated_at": string,"updated_by": string | null,"user_month_cap_usd": number
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_month_cap_usd"?: number,"daily_upload_cap"?: number,"daily_variant_cap"?: number,"global_month_cap_usd"?: number,"singleton"?: boolean,"step_budget_sec"?: number,"stop_switch"?: boolean,"updated_at"?: string,"updated_by"?: string | null,"user_month_cap_usd"?: number
                  }
                  Update: {
                    "admin_month_cap_usd"?: number,"daily_upload_cap"?: number,"daily_variant_cap"?: number,"global_month_cap_usd"?: number,"singleton"?: boolean,"step_budget_sec"?: number,"stop_switch"?: boolean,"updated_at"?: string,"updated_by"?: string | null,"user_month_cap_usd"?: number
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "acquire_step":
{ Args: { "p_job": string,"p_lease_sec"?: number,"p_step"?: string }; Returns: Json
                           },
"add_concept":
{ Args: { "p_chunk_ids": (string)[],"p_difficulty_slots": Json,"p_heading_paths": Json,"p_job": string,"p_target_count": number,"p_title": string,"p_unit"?: string,"p_weight": number }; Returns: string
                           },
"admit_job":
{ Args: { "p_estimated_usd": number,"p_gen_model": string,"p_idempotency_key": string,"p_judge_model": string,"p_kind": string,"p_max_usd": number,"p_owner": string,"p_params": Json,"p_prompt_version": string,"p_subject"?: string }; Returns: Json
                           },
"approve_publish_request":
{ Args: { "p_content_hash": string,"p_memo"?: string,"p_request_id": string,"p_subject": string,"p_title": string,"p_unit_path": (string)[] }; Returns: Json
                           },
"complete_step":
{ Args: { "p_error"?: string,"p_final"?: boolean,"p_log"?: Json,"p_owner": string,"p_status": string,"p_step": string,"p_token": string }; Returns: undefined
                           },
"enqueue_step":
{ Args: { "p_concept"?: string,"p_job": string,"p_kind": string,"p_not_before"?: string }; Returns: string
                           },
"finish_job":
{ Args: { "p_error_code"?: string,"p_job": string,"p_owner": string,"p_status": string }; Returns: undefined
                           },
"month_final_usd":
{ Args: { "p_from": string }; Returns: number
                           },
"owns_personal_set":
{ Args: { "p_set": string }; Returns: boolean
                           },
"pending_request_preview":
{ Args: { "p_request_id": string }; Returns: {
              "choices": Json,"content_hash": string,"correct_choice": number,"difficulty": string,"explanation": string,"format": string,"hint": string,"ord": number,"prompt": string,"question_id": string,"source_quote": string,"tags": (string)[]
            }[]
                           },
"reap_my_stale_jobs":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"reap_stale_jobs":
{ Args: { "p_grace_sec"?: number,"p_owner"?: string }; Returns: number
                           },
"record_cost":
{ Args: { "p_attempt": number,"p_input_tokens": number,"p_job": string,"p_model": string,"p_output_tokens": number,"p_owner": string,"p_seq": number,"p_step": string,"p_unit_in": number,"p_unit_out": number }; Returns: number
                           },
"requeue_step":
{ Args: { "p_step": string }; Returns: undefined
                           },
"set_content_hash":
{ Args: { "p_set": string }; Returns: string
                           },
"settle_failed_job":
{ Args: { "p_job": string }; Returns: undefined
                           },
"start_job":
{ Args: { "p_job": string,"p_owner": string }; Returns: undefined
                           },
"withdraw_publish_request":
{ Args: { "p_request_id": string }; Returns: boolean
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"catalog": {
          Tables: {
            "categories": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"slug": string | null,"sort": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"slug"?: string | null,"sort"?: number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"slug"?: string | null,"sort"?: number
                  }
                  Relationships: [
                    
                  ]
                },"choices": {
                  Row: {
                    "explanation": string | null,"id": string,"is_correct": boolean,"ord": number,"question_id": string,"text": string
                  }
                  ComputedFields: never
                  Insert: {
                    "explanation"?: string | null,"id"?: string,"is_correct"?: boolean,"ord": number,"question_id": string,"text": string
                  }
                  Update: {
                    "explanation"?: string | null,"id"?: string,"is_correct"?: boolean,"ord"?: number,"question_id"?: string,"text"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "choices_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "questions"
      referencedColumns: ["id"]
    }
                  ]
                },"collection_items": {
                  Row: {
                    "added_at": string,"collection_id": string,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"collection_id": string,"question_id": string
                  }
                  Update: {
                    "added_at"?: string,"collection_id"?: string,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "collection_items_collection_id_fkey"
      columns: ["collection_id"]
isOneToOne: false
      referencedRelation: "collections"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "collection_items_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "questions"
      referencedColumns: ["id"]
    }
                  ]
                },"collections": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"parent_id": string | null,"scope": string,"sort": number,"subject_id": string,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: string,"parent_id"?: string | null,"scope"?: string,"sort"?: number,"subject_id": string,"title": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"parent_id"?: string | null,"scope"?: string,"sort"?: number,"subject_id"?: string,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "collections_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "collections"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "collections_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    }
                  ]
                },"question_sets": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"source_filename": string | null,"subject_id": string,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"source_filename"?: string | null,"subject_id": string,"title": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"source_filename"?: string | null,"subject_id"?: string,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "question_sets_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    }
                  ]
                },"questions": {
                  Row: {
                    "choice_count": number,"correct_choice": number | null,"created_at": string,"difficulty": string | null,"explanation": string | null,"format": string,"hint": string | null,"id": string,"kind": string,"lesson_id": string | null,"needs_review": boolean,"ord": number,"parent_question_id": string | null,"points": number | null,"prompt": string,"set_id": string | null,"source_page": number | null,"source_quote": string | null,"subject_id": string,"tags": (string)[],"topic": string | null,"trap_types": (string)[],"unit_confidence": number | null,"unit_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "choice_count"?: number,"correct_choice"?: number | null,"created_at"?: string,"difficulty"?: string | null,"explanation"?: string | null,"format"?: string,"hint"?: string | null,"id"?: string,"kind"?: string,"lesson_id"?: string | null,"needs_review"?: boolean,"ord"?: number,"parent_question_id"?: string | null,"points"?: number | null,"prompt": string,"set_id"?: string | null,"source_page"?: number | null,"source_quote"?: string | null,"subject_id": string,"tags"?: (string)[],"topic"?: string | null,"trap_types"?: (string)[],"unit_confidence"?: number | null,"unit_id"?: string | null
                  }
                  Update: {
                    "choice_count"?: number,"correct_choice"?: number | null,"created_at"?: string,"difficulty"?: string | null,"explanation"?: string | null,"format"?: string,"hint"?: string | null,"id"?: string,"kind"?: string,"lesson_id"?: string | null,"needs_review"?: boolean,"ord"?: number,"parent_question_id"?: string | null,"points"?: number | null,"prompt"?: string,"set_id"?: string | null,"source_page"?: number | null,"source_quote"?: string | null,"subject_id"?: string,"tags"?: (string)[],"topic"?: string | null,"trap_types"?: (string)[],"unit_confidence"?: number | null,"unit_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "questions_parent_question_id_fkey"
      columns: ["parent_question_id"]
isOneToOne: false
      referencedRelation: "questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "questions_set_id_fkey"
      columns: ["set_id"]
isOneToOne: false
      referencedRelation: "question_sets"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "questions_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "questions_unit_id_fkey"
      columns: ["unit_id"]
isOneToOne: false
      referencedRelation: "units"
      referencedColumns: ["id"]
    }
                  ]
                },"slug_history": {
                  Row: {
                    "created_at": string,"entity_id": string,"id": string,"kind": string,"old_slug": string,"scope_id": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"entity_id": string,"id"?: string,"kind": string,"old_slug": string,"scope_id"?: string | null,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"entity_id"?: string,"id"?: string,"kind"?: string,"old_slug"?: string,"scope_id"?: string | null,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"subjects": {
                  Row: {
                    "base_subject_id": string | null,"category_id": string | null,"created_at": string,"exam_only": boolean,"id": string,"name": string,"owner_id": string | null,"short_name": string | null,"slug": string | null,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "base_subject_id"?: string | null,"category_id"?: string | null,"created_at"?: string,"exam_only"?: boolean,"id"?: string,"name": string,"owner_id"?: string | null,"short_name"?: string | null,"slug"?: string | null,"visibility"?: string
                  }
                  Update: {
                    "base_subject_id"?: string | null,"category_id"?: string | null,"created_at"?: string,"exam_only"?: boolean,"id"?: string,"name"?: string,"owner_id"?: string | null,"short_name"?: string | null,"slug"?: string | null,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "subjects_base_subject_id_fkey"
      columns: ["base_subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "subjects_category_id_fkey"
      columns: ["category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["id"]
    }
                  ]
                },"units": {
                  Row: {
                    "created_at": string,"id": string,"no": number | null,"parent_id": string | null,"priority": number | null,"slug": string | null,"sort": number,"subject_id": string,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"no"?: number | null,"parent_id"?: string | null,"priority"?: number | null,"slug"?: string | null,"sort"?: number,"subject_id": string,"title": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"no"?: number | null,"parent_id"?: string | null,"priority"?: number | null,"slug"?: string | null,"sort"?: number,"subject_id"?: string,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "units_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "units"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "units_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "add_personal_questions":
{ Args: { "p_items": Json,"p_set_title": string,"p_subject": string,"p_unit_path": (string)[] }; Returns: Json
                           },
"apply_import":
{ Args: { "p_payload": string }; Returns: Json
                           },
"apply_slugs":
{ Args: { "p": Json }; Returns: Json
                           },
"can_edit_collection":
{ Args: { "cid": string }; Returns: boolean
                           },
"can_read_collection":
{ Args: { "cid": string }; Returns: boolean
                           },
"classify_unit":
{ Args: { "p_subject": string,"p_tokens": (string)[] }; Returns: {
              "score": number,"unit_id": string
            }[]
                           },
"correct_ords":
{ Args: { "p_list": Json,"p_single": Json }; Returns: (number)[]
                           },
"delete_unrecorded_questions":
{ Args: { "p_question_ids": (string)[] }; Returns: number
                           },
"ensure_personal_subject":
{ Args: { "p_base": string }; Returns: string
                           },
"fill_missing_slugs":
{ Args: { "p_dry_run"?: boolean }; Returns: Json
                           },
"free_slug":
{ Args: { "p_base": string,"p_id": string,"p_kind": string,"p_row": Json }; Returns: string
                           },
"guest_mode_overview":
{ Args: Record<PropertyKey, never>; Returns: {
              "category_id": string,"category_name": string,"category_slug": string,"category_sort": number,"content_count": number,"exam_only": boolean,"mode": string,"short_name": string,"subject_id": string,"subject_name": string,"subject_slug": string,"visibility": string
            }[]
                           },
"guest_resolve_old_slug":
{ Args: { "p_kind": string,"p_scope"?: string,"p_slug": string }; Returns: string
                           },
"guest_subject_address":
{ Args: { "p_segment": string }; Returns: {
              "category_id": string,"category_slug": string,"exam_only": boolean,"subject_id": string,"subject_slug": string
            }[]
                           },
"lock_slug_scope":
{ Args: { "p_kind": string,"p_row": Json }; Returns: undefined
                           },
"mode_overview":
{ Args: Record<PropertyKey, never>; Returns: {
              "category_id": string,"category_name": string,"category_slug": string,"category_sort": number,"content_count": number,"exam_only": boolean,"mode": string,"short_name": string,"subject_id": string,"subject_name": string,"subject_slug": string,"visibility": string
            }[]
                           },
"personal_item_problem":
{ Args: { "v": Json }; Returns: string
                           },
"question_counts_by_subject":
{ Args: Record<PropertyKey, never>; Returns: {
              "n": number,"subject_id": string
            }[]
                           },
"question_counts_by_unit":
{ Args: { "p_subject": string }; Returns: {
              "n": number,"unit_id": string
            }[]
                           },
"resolve_old_slug":
{ Args: { "p_kind": string,"p_scope"?: string,"p_slug": string }; Returns: string
                           },
"slug_base":
{ Args: { "p_id": string,"p_kind": string,"p_name": string,"p_no": number,"p_personal"?: boolean }; Returns: string
                           },
"unit_subtree":
{ Args: { "root_ids": (string)[] }; Returns: string[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"community": {
          Tables: {
            "posts": {
                  Row: {
                    "admin_reply": string | null,"body": string,"created_at": string,"id": string,"kind": string,"status": string,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_reply"?: string | null,"body": string,"created_at"?: string,"id"?: string,"kind"?: string,"status"?: string,"title": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "admin_reply"?: string | null,"body"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"status"?: string,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"reports": {
                  Row: {
                    "created_at": string,"id": string,"kind": string,"message": string,"question_id": string,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"message": string,"question_id": string,"status"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"message"?: string,"question_id"?: string,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "posts_view": {
                  Row: {
                    "admin_reply": string | null,"author": string | null,"body": string,"created_at": string,"id": string,"kind": string,"status": string,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            [_ in never]: never
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"curriculum": {
          Tables: {
            "lessons": {
                  Row: {
                    "body_md": string,"created_at": string,"created_by": string | null,"id": string,"slug": string | null,"status": string,"subject_id": string,"title": string,"track_id": string | null,"unit_id": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "body_md"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"slug"?: string | null,"status"?: string,"subject_id": string,"title": string,"track_id"?: string | null,"unit_id": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "body_md"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"slug"?: string | null,"status"?: string,"subject_id"?: string,"title"?: string,"track_id"?: string | null,"unit_id"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "lessons_track_fk"
      columns: ["track_id","subject_id"]
isOneToOne: false
      referencedRelation: "tracks"
      referencedColumns: ["id","subject_id"]
    }
                  ]
                },"slug_history": {
                  Row: {
                    "created_at": string,"entity_id": string,"id": string,"old_slug": string,"scope_id": string,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"entity_id": string,"id"?: string,"old_slug": string,"scope_id": string,"seq"?: never
                  }
                  Update: {
                    "created_at"?: string,"entity_id"?: string,"id"?: string,"old_slug"?: string,"scope_id"?: string,"seq"?: never
                  }
                  Relationships: [
                    
                  ]
                },"summaries": {
                  Row: {
                    "body": NonNullable<Json>,"created_at": string,"id": string,"status": string,"subject_id": string,"track_id": string | null,"unit_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"status"?: string,"subject_id": string,"track_id"?: string | null,"unit_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "body"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"status"?: string,"subject_id"?: string,"track_id"?: string | null,"unit_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "summaries_track_fk"
      columns: ["track_id","subject_id"]
isOneToOne: false
      referencedRelation: "tracks"
      referencedColumns: ["id","subject_id"]
    }
                  ]
                },"tracks": {
                  Row: {
                    "created_at": string,"id": string,"level": number,"name": string,"sort": number,"subject_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"level"?: number,"name": string,"sort"?: number,"subject_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"level"?: number,"name"?: string,"sort"?: number,"subject_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "apply_lesson_slugs":
{ Args: { "p": Json }; Returns: number
                           },
"check_question_used":
{ Args: { "p_question": string }; Returns: boolean
                           },
"check_signature":
{ Args: { "p_correct": (number)[],"p_prompt": string,"p_texts": (string)[] }; Returns: string
                           },
"editable_subject_ids":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"fill_missing_lesson_slugs":
{ Args: { "p_dry_run"?: boolean }; Returns: number
                           },
"free_lesson_slug":
{ Args: { "p_base": string,"p_id": string,"p_unit": string }; Returns: string
                           },
"guest_summaries":
{ Args: { "p_subject": string }; Returns: {
              "body": Json,"created_at": string,"id": string,"status": string,"subject_id": string,"track_id": string,"unit_id": string,"updated_at": string
            }[]
                           },
"import_lesson":
{ Args: { "p_body_md": string,"p_dry_run"?: boolean,"p_page_count": number,"p_questions": Json,"p_status": string,"p_subject": string,"p_title": string,"p_track": string,"p_unit": string }; Returns: Json
                           },
"lesson_checks":
{ Args: { "p_subject": string }; Returns: {
              "lesson_id": string,"ord": number,"question": Json
            }[]
                           },
"plan_check_import":
{ Args: { "p_lesson": string,"p_questions": Json }; Returns: {
              "action": string,"idx": number,"question_id": string
            }[]
                           },
"resolve_old_lesson_slug":
{ Args: { "p_slug": string,"p_unit": string }; Returns: string
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"knowledge": {
          Tables: {
            "ai_usage": {
                  Row: {
                    "created_at": string,"id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"chat_logs": {
                  Row: {
                    "answer": string | null,"created_at": string,"id": string,"question": string,"question_id": string | null,"sources": NonNullable<Json>,"subject_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer"?: string | null,"created_at"?: string,"id"?: string,"question": string,"question_id"?: string | null,"sources"?: NonNullable<Json>,"subject_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "answer"?: string | null,"created_at"?: string,"id"?: string,"question"?: string,"question_id"?: string | null,"sources"?: NonNullable<Json>,"subject_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"chunks": {
                  Row: {
                    "content": string,"embedded_at": string | null,"embedding": unknown,"embedding_model": string | null,"heading": string | null,"id": string,"ord": number,"page": number | null,"source_id": string,"subject_id": string,"tsv": unknown,"unit_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"embedded_at"?: string | null,"embedding"?: unknown,"embedding_model"?: string | null,"heading"?: string | null,"id"?: string,"ord": number,"page"?: number | null,"source_id": string,"subject_id": string,"tsv"?: never,"unit_id"?: string | null
                  }
                  Update: {
                    "content"?: string,"embedded_at"?: string | null,"embedding"?: unknown,"embedding_model"?: string | null,"heading"?: string | null,"id"?: string,"ord"?: number,"page"?: number | null,"source_id"?: string,"subject_id"?: string,"tsv"?: never,"unit_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "source_chunks_source_id_fkey"
      columns: ["source_id"]
isOneToOne: false
      referencedRelation: "sources"
      referencedColumns: ["id"]
    }
                  ]
                },"files": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"page_from": number | null,"page_offset": number,"page_to": number | null,"pages": number | null,"storage_path": string,"subject_id": string,"title": string | null,"unit_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name"?: string,"page_from"?: number | null,"page_offset"?: number,"page_to"?: number | null,"pages"?: number | null,"storage_path": string,"subject_id": string,"title"?: string | null,"unit_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"page_from"?: number | null,"page_offset"?: number,"page_to"?: number | null,"pages"?: number | null,"storage_path"?: string,"subject_id"?: string,"title"?: string | null,"unit_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"sources": {
                  Row: {
                    "content": string,"created_at": string,"id": string,"kind": string,"page_range": string | null,"subject_id": string,"title": string,"tsv": unknown,"unit_id": string | null,"url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"created_at"?: string,"id"?: string,"kind"?: string,"page_range"?: string | null,"subject_id": string,"title": string,"tsv"?: never,"unit_id"?: string | null,"url"?: string | null
                  }
                  Update: {
                    "content"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"page_range"?: string | null,"subject_id"?: string,"title"?: string,"tsv"?: never,"unit_id"?: string | null,"url"?: string | null
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "ai_usage_consume_counted":
{ Args: { "p_limit": number }; Returns: Json
                           },
"match_chunks":
{ Args: { "p_embedding"?: string,"p_limit"?: number,"p_subject": string,"p_tokens"?: (string)[],"p_unit_ids"?: (string)[] }; Returns: {
              "chunk_id": string,"content": string,"heading": string,"kind": string,"kw_rank": number,"ord": number,"page": number,"score": number,"source_id": string,"source_title": string,"source_url": string,"unit_id": string,"unit_no": number,"vec_rank": number
            }[]
                           },
"owned_personal_subject_ids":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"search_chunks":
{ Args: { "p_limit"?: number,"p_subject": string,"p_tokens": (string)[],"p_unit_ids"?: (string)[] }; Returns: {
              "chunk_id": string,"content": string,"heading": string,"kind": string,"ord": number,"page": number,"score": number,"source_id": string,"source_title": string,"source_url": string,"unit_id": string,"unit_no": number
            }[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"learning": {
          Tables: {
            "attempt_choices": {
                  Row: {
                    "attempt_id": string,"ord": number
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_id": string,"ord": number
                  }
                  Update: {
                    "attempt_id"?: string,"ord"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "attempt_choices_attempt_id_fkey"
      columns: ["attempt_id"]
isOneToOne: false
      referencedRelation: "attempts"
      referencedColumns: ["id"]
    }
                  ]
                },"attempts": {
                  Row: {
                    "confused": boolean,"created_at": string,"elapsed_sec": number | null,"id": string,"is_correct": boolean | null,"question_id": string,"selected_ord": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "confused"?: boolean,"created_at"?: string,"elapsed_sec"?: number | null,"id"?: string,"is_correct"?: boolean | null,"question_id": string,"selected_ord"?: number | null,"user_id": string
                  }
                  Update: {
                    "confused"?: boolean,"created_at"?: string,"elapsed_sec"?: number | null,"id"?: string,"is_correct"?: boolean | null,"question_id"?: string,"selected_ord"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"exam_answer_choices": {
                  Row: {
                    "ord": number,"question_id": string,"sitting_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ord": number,"question_id": string,"sitting_id": string
                  }
                  Update: {
                    "ord"?: number,"question_id"?: string,"sitting_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "exam_answer_choices_sitting_id_question_id_fkey"
      columns: ["sitting_id","question_id"]
isOneToOne: false
      referencedRelation: "exam_answers"
      referencedColumns: ["sitting_id","question_id"]
    }
                  ]
                },"exam_answers": {
                  Row: {
                    "answered_at": string,"confused": boolean,"is_correct": boolean | null,"question_id": string,"selected_ord": number | null,"sitting_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answered_at"?: string,"confused"?: boolean,"is_correct"?: boolean | null,"question_id": string,"selected_ord"?: number | null,"sitting_id": string
                  }
                  Update: {
                    "answered_at"?: string,"confused"?: boolean,"is_correct"?: boolean | null,"question_id"?: string,"selected_ord"?: number | null,"sitting_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "exam_answers_sitting_id_fkey"
      columns: ["sitting_id"]
isOneToOne: false
      referencedRelation: "exam_sittings"
      referencedColumns: ["id"]
    }
                  ]
                },"exam_sittings": {
                  Row: {
                    "correct_count": number | null,"created_at": string,"duration_sec": number,"id": string,"paper_kind": string,"paper_ref": NonNullable<Json>,"question_ids": (string)[],"started_at": string,"subject_id": string,"submit_reason": string | null,"submitted_at": string | null,"title": string,"total": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "correct_count"?: number | null,"created_at"?: string,"duration_sec": number,"id"?: string,"paper_kind": string,"paper_ref"?: NonNullable<Json>,"question_ids": (string)[],"started_at"?: string,"subject_id": string,"submit_reason"?: string | null,"submitted_at"?: string | null,"title": string,"total": number,"user_id": string
                  }
                  Update: {
                    "correct_count"?: number | null,"created_at"?: string,"duration_sec"?: number,"id"?: string,"paper_kind"?: string,"paper_ref"?: NonNullable<Json>,"question_ids"?: (string)[],"started_at"?: string,"subject_id"?: string,"submit_reason"?: string | null,"submitted_at"?: string | null,"title"?: string,"total"?: number,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"hidden_items": {
                  Row: {
                    "created_at": string,"kind": string,"target_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"kind": string,"target_id": string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"kind"?: string,"target_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"lesson_progress": {
                  Row: {
                    "check_rounds": number,"completed_at": string | null,"completed_reason": string | null,"created_at": string,"last_page": number,"last_round_at": string | null,"lesson_id": string,"max_page": number,"page_count": number,"subject_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "check_rounds"?: number,"completed_at"?: string | null,"completed_reason"?: string | null,"created_at"?: string,"last_page"?: number,"last_round_at"?: string | null,"lesson_id": string,"max_page"?: number,"page_count"?: number,"subject_id": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "check_rounds"?: number,"completed_at"?: string | null,"completed_reason"?: string | null,"created_at"?: string,"last_page"?: number,"last_round_at"?: string | null,"lesson_id"?: string,"max_page"?: number,"page_count"?: number,"subject_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"marks": {
                  Row: {
                    "at": string,"kind": string,"question_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "at"?: string,"kind": string,"question_id": string,"user_id": string
                  }
                  Update: {
                    "at"?: string,"kind"?: string,"question_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"notes": {
                  Row: {
                    "content": string,"created_at": string,"question_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"created_at"?: string,"question_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "content"?: string,"created_at"?: string,"question_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"quiz_sessions": {
                  Row: {
                    "answers": NonNullable<Json>,"created_at": string,"finished": boolean,"id": string,"position": number,"question_ids": (string)[],"subject_id": string | null,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answers"?: NonNullable<Json>,"created_at"?: string,"finished"?: boolean,"id"?: string,"position"?: number,"question_ids": (string)[],"subject_id"?: string | null,"title"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "answers"?: NonNullable<Json>,"created_at"?: string,"finished"?: boolean,"id"?: string,"position"?: number,"question_ids"?: (string)[],"subject_id"?: string | null,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "effective_user":
{ Args: { "p_user": string }; Returns: string
                           },
"exam_answer":
{ Args: { "p_confused"?: boolean,"p_ord": number,"p_question": string,"p_sitting": string }; Returns: undefined
                           } |
{ Args: { "p_confused"?: boolean,"p_ords": (number)[],"p_question": string,"p_sitting": string }; Returns: undefined
                           },
"exam_finalize":
{ Args: { "p_sitting": string }; Returns: {
              "correct_count": number | null,
"created_at": string,
"duration_sec": number,
"id": string,
"paper_kind": string,
"paper_ref": NonNullable<Json>,
"question_ids": (string)[],
"started_at": string,
"subject_id": string,
"submit_reason": string | null,
"submitted_at": string | null,
"title": string,
"total": number,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "exam_sittings"
        isOneToOne: true
        isSetofReturn: false
      } },
"exam_start":
{ Args: { "p_duration_sec": number,"p_paper_kind": string,"p_paper_ref": Json,"p_question_ids": (string)[],"p_subject": string,"p_title": string }; Returns: string
                           },
"exam_submit":
{ Args: { "p_reason": string,"p_sitting": string }; Returns: {
              "correct_count": number | null,
"created_at": string,
"duration_sec": number,
"id": string,
"paper_kind": string,
"paper_ref": NonNullable<Json>,
"question_ids": (string)[],
"started_at": string,
"subject_id": string,
"submit_reason": string | null,
"submitted_at": string | null,
"title": string,
"total": number,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "exam_sittings"
        isOneToOne: true
        isSetofReturn: false
      } },
"finish_check_round":
{ Args: { "p_lesson": string }; Returns: {
              "check_rounds": number,
"completed_at": string | null,
"completed_reason": string | null,
"created_at": string,
"last_page": number,
"last_round_at": string | null,
"lesson_id": string,
"max_page": number,
"page_count": number,
"subject_id": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "lesson_progress"
        isOneToOne: true
        isSetofReturn: false
      } },
"lesson_subject_for_caller":
{ Args: { "p_lesson": string }; Returns: string
                           },
"practice_overview":
{ Args: { "p_subject": string }; Returns: Json
                           },
"question_stats":
{ Args: { "p_subject": string,"p_user"?: string }; Returns: {
              "attempt_count": number,"confused_after": boolean,"difficulty": string,"kind": string,"last_correct": boolean,"last_graded_at": string,"last_weak_at": string,"question_id": string,"saved": boolean,"set_id": string,"tags": (string)[],"topic": string,"trap_types": (string)[],"unit_id": string,"wrong_after": boolean,"wrong_count": number
            }[]
                           },
"record_attempt":
{ Args: { "p_confused"?: boolean,"p_elapsed_sec"?: number,"p_ords": (number)[],"p_question": string }; Returns: string
                           },
"record_lesson_page":
{ Args: { "p_lesson": string,"p_page": number,"p_page_count": number }; Returns: {
              "check_rounds": number,
"completed_at": string | null,
"completed_reason": string | null,
"created_at": string,
"last_page": number,
"last_round_at": string | null,
"lesson_id": string,
"max_page": number,
"page_count": number,
"subject_id": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "lesson_progress"
        isOneToOne: true
        isSetofReturn: false
      } },
"subject_activity":
{ Args: { "p_user"?: string }; Returns: {
              "attempt_count": number,"last_at": string,"subject_id": string,"weak_count": number
            }[]
                           },
"trim_lesson_progress":
{ Args: { "p_lesson": string,"p_page_count": number }; Returns: number
                           },
"unit_attempt_counts":
{ Args: { "p_subject": string,"p_user"?: string }; Returns: {
              "attempts": number,"n": number,"n_correct": number,"unit_id": string
            }[]
                           },
"unit_progress":
{ Args: { "p_subject": string,"p_user"?: string }; Returns: {
              "answered": number,"covered": number,"session_id": string,"unit_id": string
            }[]
                           },
"unit_round_scores":
{ Args: { "p_subject": string,"p_user"?: string }; Returns: {
              "n": number,"n_correct": number,"round_no": number,"unit_id": string
            }[]
                           },
"unsolved_questions":
{ Args: { "p_subject": string,"p_user"?: string }; Returns: {
              "id": string,"set_id": string,"tags": (string)[],"unit_id": string
            }[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "show_limit":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"show_trgm":
{ Args: { "": string }; Returns: (string)[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "access": {
          Enums: {
            
          }
        },"authoring": {
          Enums: {
            
          }
        },"catalog": {
          Enums: {
            
          }
        },"community": {
          Enums: {
            
          }
        },"curriculum": {
          Enums: {
            
          }
        },"knowledge": {
          Enums: {
            
          }
        },"learning": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
