
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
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
            "ai_insights": {
                  Row: {
                    "body": string | null,"created_at": string,"id": string,"kind": string,"model": string | null,"on_date": string,"status": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string | null,"created_at"?: string,"id"?: string,"kind": string,"model"?: string | null,"on_date": string,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "body"?: string | null,"created_at"?: string,"id"?: string,"kind"?: string,"model"?: string | null,"on_date"?: string,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_insights_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"alert_settings": {
                  Row: {
                    "budgets": boolean,"cash_reminder": boolean,"days_before": number,"payday": boolean,"same_day": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "budgets"?: boolean,"cash_reminder"?: boolean,"days_before"?: number,"payday"?: boolean,"same_day"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "budgets"?: boolean,"cash_reminder"?: boolean,"days_before"?: number,"payday"?: boolean,"same_day"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "alert_settings_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"categories": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"icon": string,"id": string,"is_ant": boolean,"is_system": boolean,"kind": Database["public"]['Enums']["category_kind"],"name": string,"opening_budget": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"icon"?: string,"id"?: string,"is_ant"?: boolean,"is_system"?: boolean,"kind": Database["public"]['Enums']["category_kind"],"name": string,"opening_budget"?: number | null,"user_id"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"icon"?: string,"id"?: string,"is_ant"?: boolean,"is_system"?: boolean,"kind"?: Database["public"]['Enums']["category_kind"],"name"?: string,"opening_budget"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "categories_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"chat_messages": {
                  Row: {
                    "body": string,"created_at": string,"id": string,"on_date": string,"role": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"id"?: string,"on_date": string,"role": string,"user_id"?: string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"id"?: string,"on_date"?: string,"role"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "chat_messages_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"credit_cards": {
                  Row: {
                    "created_at": string,"id": string,"monthly_rate": number,"opening_separated": number | null,"payment_day": number,"pocket_id": string,"rate_is_estimated": boolean,"split": Database["public"]['Enums']["expense_split"],"statement_day": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"monthly_rate"?: number,"opening_separated"?: number | null,"payment_day": number,"pocket_id": string,"rate_is_estimated"?: boolean,"split"?: Database["public"]['Enums']["expense_split"],"statement_day": number,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"monthly_rate"?: number,"opening_separated"?: number | null,"payment_day"?: number,"pocket_id"?: string,"rate_is_estimated"?: boolean,"split"?: Database["public"]['Enums']["expense_split"],"statement_day"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "credit_cards_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "credit_cards_user_id_pocket_id_fkey"
      columns: ["user_id","pocket_id"]
isOneToOne: false
      referencedRelation: "pockets"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"debts": {
                  Row: {
                    "closed_at": string | null,"created_at": string,"due_date": string | null,"id": string,"installment_amount": number,"installments_remaining": number,"monthly_rate": number | null,"name": string,"opening_separated": number | null,"original_amount": number,"payment_day": number,"payment_type": Database["public"]['Enums']["debt_payment_type"],"split": Database["public"]['Enums']["expense_split"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "closed_at"?: string | null,"created_at"?: string,"due_date"?: string | null,"id"?: string,"installment_amount": number,"installments_remaining": number,"monthly_rate"?: number | null,"name": string,"opening_separated"?: number | null,"original_amount": number,"payment_day": number,"payment_type"?: Database["public"]['Enums']["debt_payment_type"],"split"?: Database["public"]['Enums']["expense_split"],"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "closed_at"?: string | null,"created_at"?: string,"due_date"?: string | null,"id"?: string,"installment_amount"?: number,"installments_remaining"?: number,"monthly_rate"?: number | null,"name"?: string,"opening_separated"?: number | null,"original_amount"?: number,"payment_day"?: number,"payment_type"?: Database["public"]['Enums']["debt_payment_type"],"split"?: Database["public"]['Enums']["expense_split"],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "debts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"fixed_expenses": {
                  Row: {
                    "active": boolean,"amount": number,"card_from": string | null,"category_id": string | null,"created_at": string,"due_day": number,"id": string,"name": string,"per_period": boolean,"split": Database["public"]['Enums']["expense_split"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"amount": number,"card_from"?: string | null,"category_id"?: string | null,"created_at"?: string,"due_day": number,"id"?: string,"name": string,"per_period"?: boolean,"split"?: Database["public"]['Enums']["expense_split"],"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "active"?: boolean,"amount"?: number,"card_from"?: string | null,"category_id"?: string | null,"created_at"?: string,"due_day"?: number,"id"?: string,"name"?: string,"per_period"?: boolean,"split"?: Database["public"]['Enums']["expense_split"],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fixed_expenses_user_id_category_id_fkey"
      columns: ["user_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "fixed_expenses_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"goals": {
                  Row: {
                    "achieved_at": string | null,"contribution": number | null,"created_at": string,"id": string,"name": string,"split": Database["public"]['Enums']["expense_split"],"target_amount": number,"target_date": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "achieved_at"?: string | null,"contribution"?: number | null,"created_at"?: string,"id"?: string,"name": string,"split"?: Database["public"]['Enums']["expense_split"],"target_amount": number,"target_date"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "achieved_at"?: string | null,"contribution"?: number | null,"created_at"?: string,"id"?: string,"name"?: string,"split"?: Database["public"]['Enums']["expense_split"],"target_amount"?: number,"target_date"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "goals_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"installment_plans": {
                  Row: {
                    "created_at": string,"credit_card_id": string,"id": string,"installments_count": number,"is_initial": boolean,"kind": Database["public"]['Enums']["installment_plan_kind"],"movement_id": string | null,"name": string,"principal": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"credit_card_id": string,"id"?: string,"installments_count": number,"is_initial"?: boolean,"kind": Database["public"]['Enums']["installment_plan_kind"],"movement_id"?: string | null,"name": string,"principal": number,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"credit_card_id"?: string,"id"?: string,"installments_count"?: number,"is_initial"?: boolean,"kind"?: Database["public"]['Enums']["installment_plan_kind"],"movement_id"?: string | null,"name"?: string,"principal"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "installment_plans_user_id_credit_card_id_fkey"
      columns: ["user_id","credit_card_id"]
isOneToOne: false
      referencedRelation: "credit_cards"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "installment_plans_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "installment_plans_user_id_movement_id_fkey"
      columns: ["user_id","movement_id"]
isOneToOne: false
      referencedRelation: "movements"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"movements": {
                  Row: {
                    "amount": number,"category_id": string | null,"counted_on": string | null,"created_at": string,"description": string | null,"fixed_due_on": string | null,"fixed_prior": boolean,"fixed_source": Database["public"]['Enums']["pocket_kind"],"id": string,"kind": Database["public"]['Enums']["movement_kind"],"occurred_on": string,"origin": Database["public"]['Enums']["movement_origin"],"parent_id": string | null,"pay_period_id": string | null,"pocket_id": string,"to_pocket_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"category_id"?: string | null,"counted_on"?: string | null,"created_at"?: string,"description"?: string | null,"fixed_due_on"?: string | null,"fixed_prior"?: boolean,"fixed_source"?: Database["public"]['Enums']["pocket_kind"],"id"?: string,"kind": Database["public"]['Enums']["movement_kind"],"occurred_on": string,"origin"?: Database["public"]['Enums']["movement_origin"],"parent_id"?: string | null,"pay_period_id"?: string | null,"pocket_id": string,"to_pocket_id"?: string | null,"user_id"?: string
                  }
                  Update: {
                    "amount"?: number,"category_id"?: string | null,"counted_on"?: string | null,"created_at"?: string,"description"?: string | null,"fixed_due_on"?: string | null,"fixed_prior"?: boolean,"fixed_source"?: Database["public"]['Enums']["pocket_kind"],"id"?: string,"kind"?: Database["public"]['Enums']["movement_kind"],"occurred_on"?: string,"origin"?: Database["public"]['Enums']["movement_origin"],"parent_id"?: string | null,"pay_period_id"?: string | null,"pocket_id"?: string,"to_pocket_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "movements_parent_fkey"
      columns: ["user_id","parent_id"]
isOneToOne: false
      referencedRelation: "movements"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "movements_pay_period_fkey"
      columns: ["user_id","pay_period_id"]
isOneToOne: false
      referencedRelation: "pay_periods"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "movements_user_id_category_id_fkey"
      columns: ["user_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "movements_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "movements_user_id_pocket_id_fkey"
      columns: ["user_id","pocket_id"]
isOneToOne: false
      referencedRelation: "pockets"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "movements_user_id_to_pocket_id_fkey"
      columns: ["user_id","to_pocket_id"]
isOneToOne: false
      referencedRelation: "pockets"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"pay_periods": {
                  Row: {
                    "amount_received": number,"closed_at": string | null,"created_at": string,"expected_end_on": string,"id": string,"movement_id": string,"pay_month": string,"pay_slot": number,"prior_covered": boolean,"started_on": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_received": number,"closed_at"?: string | null,"created_at"?: string,"expected_end_on": string,"id"?: string,"movement_id": string,"pay_month": string,"pay_slot": number,"prior_covered"?: boolean,"started_on": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "amount_received"?: number,"closed_at"?: string | null,"created_at"?: string,"expected_end_on"?: string,"id"?: string,"movement_id"?: string,"pay_month"?: string,"pay_slot"?: number,"prior_covered"?: boolean,"started_on"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pay_periods_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pay_periods_user_id_movement_id_fkey"
      columns: ["user_id","movement_id"]
isOneToOne: false
      referencedRelation: "movements"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"period_budgets": {
                  Row: {
                    "amount": number,"category_id": string,"pay_period_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"category_id": string,"pay_period_id": string,"user_id"?: string
                  }
                  Update: {
                    "amount"?: number,"category_id"?: string,"pay_period_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "period_budgets_user_id_category_id_fkey"
      columns: ["user_id","category_id"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "period_budgets_user_id_pay_period_id_fkey"
      columns: ["user_id","pay_period_id"]
isOneToOne: false
      referencedRelation: "pay_periods"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"pockets": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"debt_id": string | null,"fixed_expense_id": string | null,"goal_id": string | null,"id": string,"kind": Database["public"]['Enums']["pocket_kind"],"name": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"debt_id"?: string | null,"fixed_expense_id"?: string | null,"goal_id"?: string | null,"id"?: string,"kind": Database["public"]['Enums']["pocket_kind"],"name": string,"user_id"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"debt_id"?: string | null,"fixed_expense_id"?: string | null,"goal_id"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["pocket_kind"],"name"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "pockets_debt_fkey"
      columns: ["user_id","debt_id"]
isOneToOne: false
      referencedRelation: "debts"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "pockets_fixed_expense_fkey"
      columns: ["user_id","fixed_expense_id"]
isOneToOne: false
      referencedRelation: "fixed_expenses"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "pockets_goal_fkey"
      columns: ["user_id","goal_id"]
isOneToOne: false
      referencedRelation: "goals"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "pockets_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "ant_threshold": number,"created_at": string,"currency": string,"first_pay_amount": number | null,"first_pay_on": string | null,"id": string,"monthly_income": number | null,"name": string,"onboarding_completed": boolean,"onboarding_step": number,"pay_days": (number)[],"pay_frequency": Database["public"]['Enums']["pay_frequency"],"time_zone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ant_threshold"?: number,"created_at"?: string,"currency"?: string,"first_pay_amount"?: number | null,"first_pay_on"?: string | null,"id": string,"monthly_income"?: number | null,"name": string,"onboarding_completed"?: boolean,"onboarding_step"?: number,"pay_days"?: (number)[],"pay_frequency"?: Database["public"]['Enums']["pay_frequency"],"time_zone"?: string,"updated_at"?: string
                  }
                  Update: {
                    "ant_threshold"?: number,"created_at"?: string,"currency"?: string,"first_pay_amount"?: number | null,"first_pay_on"?: string | null,"id"?: string,"monthly_income"?: number | null,"name"?: string,"onboarding_completed"?: boolean,"onboarding_step"?: number,"pay_days"?: (number)[],"pay_frequency"?: Database["public"]['Enums']["pay_frequency"],"time_zone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"push_subscriptions": {
                  Row: {
                    "auth": string,"created_at": string,"endpoint": string,"id": string,"p256dh": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auth": string,"created_at"?: string,"endpoint": string,"id"?: string,"p256dh": string,"user_id"?: string
                  }
                  Update: {
                    "auth"?: string,"created_at"?: string,"endpoint"?: string,"id"?: string,"p256dh"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "push_subscriptions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"rate_limits": {
                  Row: {
                    "hits": number,"key": string,"resets_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "hits": number,"key": string,"resets_at": string
                  }
                  Update: {
                    "hits"?: number,"key"?: string,"resets_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"sent_alerts": {
                  Row: {
                    "key": string,"sent_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "key": string,"sent_at"?: string,"user_id": string
                  }
                  Update: {
                    "key"?: string,"sent_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sent_alerts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"set_asides": {
                  Row: {
                    "amount": number,"created_at": string,"due_on": string,"fixed_expense_id": string | null,"id": string,"paid_adjustment": number,"paid_movement_id": string | null,"pay_period_id": string,"prior_amount": number,"source": Database["public"]['Enums']["set_aside_source"],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"due_on": string,"fixed_expense_id"?: string | null,"id"?: string,"paid_adjustment"?: number,"paid_movement_id"?: string | null,"pay_period_id": string,"prior_amount"?: number,"source": Database["public"]['Enums']["set_aside_source"],"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"due_on"?: string,"fixed_expense_id"?: string | null,"id"?: string,"paid_adjustment"?: number,"paid_movement_id"?: string | null,"pay_period_id"?: string,"prior_amount"?: number,"source"?: Database["public"]['Enums']["set_aside_source"],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "set_asides_user_id_fixed_expense_id_fkey"
      columns: ["user_id","fixed_expense_id"]
isOneToOne: false
      referencedRelation: "fixed_expenses"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "set_asides_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "set_asides_user_id_paid_movement_id_fkey"
      columns: ["user_id","paid_movement_id"]
isOneToOne: false
      referencedRelation: "movements"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "set_asides_user_id_pay_period_id_fkey"
      columns: ["user_id","pay_period_id"]
isOneToOne: false
      referencedRelation: "pay_periods"
      referencedColumns: ["user_id","id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "balance_counted_on":
{ Args: { "p_on": string,"p_pocket": string }; Returns: string
                           },
"charge_card_fixed_expenses":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"check_pay_period_reserves":
{ Args: { "p_include_prior": boolean,"p_period": string }; Returns: undefined
                           },
"delete_pay_period":
{ Args: { "p_id": string }; Returns: undefined
                           },
"finish_onboarding":
{ Args: { "p_expected_end_on": string,"p_pay_month": string,"p_pay_slot": number }; Returns: string
                           },
"fixed_pocket_funds":
{ Args: { "p_kind": Database["public"]['Enums']["pocket_kind"],"p_pocket": string }; Returns: number
                           },
"fixed_set_aside_targets":
{ Args: { "p_period": string }; Returns: {
              "amount": number,"due_on": string,"fixed_expense_id": string,"paid": boolean,"prior_amount": number
            }[]
                           },
"fund_fixed_pockets":
{ Args: { "p_period": string }; Returns: undefined
                           },
"latest_pay_period":
{ Args: Record<PropertyKey, never>; Returns: {
              "amount_received": number,
"closed_at": string | null,
"created_at": string,
"expected_end_on": string,
"id": string,
"movement_id": string,
"pay_month": string,
"pay_slot": number,
"prior_covered": boolean,
"started_on": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "pay_periods"
        isOneToOne: true
        isSetofReturn: false
      } },
"month_day":
{ Args: { "p_day": number,"p_month": string }; Returns: string
                           },
"move_fixed_pocket":
{ Args: { "p_amount": number,"p_fixed_expense": string,"p_into_pocket": boolean,"p_occurred_on": string,"p_source"?: Database["public"]['Enums']["pocket_kind"] }; Returns: string
                           },
"open_pay_period":
{ Args: { "p_amount": number,"p_ask_prior"?: boolean,"p_expected_end_on": string,"p_pay_month": string,"p_pay_slot": number,"p_pocket_kind"?: Database["public"]['Enums']["pocket_kind"],"p_prior_covered"?: boolean,"p_prior_in_balance"?: boolean,"p_prior_source"?: Database["public"]['Enums']["pocket_kind"],"p_received_on": string }; Returns: string
                           },
"pay_fixed_expense":
{ Args: { "p_amount": number,"p_cover_from_account"?: boolean,"p_due_on"?: string,"p_fixed_expense": string,"p_occurred_on": string,"p_source"?: Database["public"]['Enums']["pocket_kind"] }; Returns: string
                           },
"pay_instance_key":
{ Args: { "p_month": string,"p_slot": number }; Returns: number
                           },
"period_spending_inputs":
{ Args: { "p_period": string,"p_today": string }; Returns: Json
                           },
"pocket_balance":
{ Args: { "p_pocket": string }; Returns: number
                           },
"pocket_balances":
{ Args: Record<PropertyKey, never>; Returns: {
              "balance": number,"kind": Database["public"]['Enums']["pocket_kind"],"name": string,"pocket_id": string
            }[]
                           },
"pocket_balances_at":
{ Args: { "p_before": string }; Returns: {
              "balance": number,"kind": Database["public"]['Enums']["pocket_kind"],"name": string,"pocket_id": string
            }[]
                           },
"preview_first_period":
{ Args: { "p_expected_end_on": string,"p_pay_month": string,"p_pay_slot": number,"p_today": string }; Returns: Json
                           },
"reconcile_debt":
{ Args: { "p_actual": number,"p_debt": string,"p_expected": number }; Returns: number
                           },
"reconcile_pocket":
{ Args: { "p_actual": number,"p_expected": number,"p_kind": Database["public"]['Enums']["pocket_kind"] }; Returns: number
                           },
"reconciliation_balance":
{ Args: { "p_kind": Database["public"]['Enums']["pocket_kind"] }; Returns: number
                           },
"save_credit_card":
{ Args: { "p_debt": number,"p_monthly_rate": number,"p_payment_day": number,"p_rate_is_estimated": boolean,"p_statement_day": number }; Returns: string
                           },
"save_period_budget":
{ Args: { "p_amount": number,"p_category": string,"p_period": string }; Returns: undefined
                           },
"save_transfer":
{ Args: { "p_amount": number,"p_description"?: string,"p_fee"?: number,"p_from": Database["public"]['Enums']["pocket_kind"],"p_id"?: string,"p_occurred_on": string }; Returns: string
                           },
"seed_user_defaults":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"set_opening_balance":
{ Args: { "p_amount": number,"p_kind": Database["public"]['Enums']["pocket_kind"] }; Returns: undefined
                           },
"set_pocket_opening":
{ Args: { "p_amount": number,"p_pocket": string }; Returns: undefined
                           },
"setup_day":
{ Args: { "p_user": string }; Returns: string
                           },
"shift_counted":
{ Args: { "p_delta": number,"p_on": string,"p_origin": Database["public"]['Enums']["movement_origin"],"p_pocket": string,"p_user": string }; Returns: undefined
                           },
"sync_set_asides":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"take_attempt":
{ Args: { "p_key": string,"p_limit": number,"p_minutes": number }; Returns: boolean
                           },
"update_pay_period":
{ Args: { "p_amount": number,"p_expected_end_on"?: string,"p_id": string,"p_pocket_kind"?: Database["public"]['Enums']["pocket_kind"],"p_received_on": string }; Returns: undefined
                           }
          }
          Enums: {
            "category_kind": "expense"|"income","debt_payment_type": "single"|"monthly","expense_split": "first"|"second"|"half","installment_plan_kind": "purchase"|"advance"|"subscription","movement_kind": "expense"|"income"|"transfer","movement_origin": "manual"|"opening_balance"|"reconciliation"|"statement"|"payday"|"set_aside","pay_frequency": "biweekly"|"monthly","pocket_kind": "account"|"cash"|"credit_card"|"fixed_expense"|"debt"|"goal","set_aside_source": "fixed_expense"|"card"|"debt"|"goal"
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
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "category_kind": ["expense", "income"],"debt_payment_type": ["single", "monthly"],"expense_split": ["first", "second", "half"],"installment_plan_kind": ["purchase", "advance", "subscription"],"movement_kind": ["expense", "income", "transfer"],"movement_origin": ["manual", "opening_balance", "reconciliation", "statement", "payday", "set_aside"],"pay_frequency": ["biweekly", "monthly"],"pocket_kind": ["account", "cash", "credit_card", "fixed_expense", "debt", "goal"],"set_aside_source": ["fixed_expense", "card", "debt", "goal"]
          }
        }
} as const
